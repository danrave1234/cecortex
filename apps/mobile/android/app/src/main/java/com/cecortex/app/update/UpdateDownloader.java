package com.cecortex.app.update;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Fetches the update manifest and downloads APKs into one folder, so that no work is lost:
 *
 * <ul>
 *   <li>A finished, verified APK stays on disk until that version is installed. Asking for it
 *       again returns the file at once, with no network use.</li>
 *   <li>An interrupted download stays as a {@code .part} file and continues from where it
 *       stopped, using an HTTP Range request.</li>
 *   <li>Nothing is handed to the installer until its SHA-256 matches the manifest.</li>
 * </ul>
 *
 * Plain Java with no Android types, so it is tested on the JVM against a local HTTP server.
 */
public final class UpdateDownloader {

    public interface Progress {
        void onProgress(long receivedBytes, long totalBytes);
    }

    public interface CancelSignal {
        boolean isCancelled();
    }

    /** Thrown when the caller cancels. The partial file is kept for the next attempt. */
    public static final class CancelledException extends IOException {
        public CancelledException() {
            super("Download cancelled.");
        }
    }

    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 30_000;
    private static final int MAX_REDIRECTS = 5;
    private static final int MAX_MANIFEST_BYTES = 64 * 1024;
    private static final Pattern CONTENT_RANGE_START = Pattern.compile("^bytes (\\d+)-");
    private static final Pattern APK_NAME = Pattern.compile("^cecortex-(\\d+)\\.apk(\\.part)?$");

    private final File dir;

    public UpdateDownloader(File dir) {
        this.dir = dir;
    }

    public File apkFile(UpdateManifest manifest) {
        return new File(dir, "cecortex-" + manifest.versionCode + ".apk");
    }

    File partFile(UpdateManifest manifest) {
        return new File(dir, "cecortex-" + manifest.versionCode + ".apk.part");
    }

    /** True when this version is already downloaded and verified, so it can be installed now. */
    public boolean isReady(UpdateManifest manifest) throws IOException {
        File apk = apkFile(manifest);
        return apk.isFile() && manifest.sha256.equals(sha256(apk));
    }

    /** Bytes already on disk for this version, finished or partial. */
    public long bytesOnDisk(UpdateManifest manifest) {
        File apk = apkFile(manifest);
        if (apk.isFile()) return apk.length();
        File part = partFile(manifest);
        return part.isFile() ? part.length() : 0L;
    }

    /**
     * Returns the verified APK for this version, downloading only what is missing.
     *
     * @throws CancelledException when {@code cancel} reports true; the partial file is kept
     * @throws IOException on network failure, an unexpected HTTP status or a checksum mismatch
     */
    public File download(UpdateManifest manifest, Progress progress, CancelSignal cancel) throws IOException {
        ensureDir();
        File apk = apkFile(manifest);
        if (isReady(manifest)) {
            if (progress != null) progress.onProgress(apk.length(), apk.length());
            return apk;
        }
        if (apk.exists() && !apk.delete()) {
            throw new IOException("Could not remove a damaged download.");
        }

        File part = partFile(manifest);
        if (manifest.size > 0 && part.length() > manifest.size) {
            deleteOrThrow(part);
        }

        // Two passes at most: if bytes kept from an earlier attempt turn out to be bad, the
        // second pass starts over from zero.
        for (int attempt = 0; attempt < 2; attempt++) {
            long offset = part.isFile() ? part.length() : 0L;
            HttpURLConnection connection = open(manifest.url, offset);
            boolean append;
            try {
                int status = connection.getResponseCode();
                if (status == HttpURLConnection.HTTP_PARTIAL && offset > 0 && rangeStart(connection) == offset) {
                    append = true;
                } else if (status == HttpURLConnection.HTTP_OK) {
                    // The server ignored the range: start the file again.
                    append = false;
                    offset = 0L;
                } else if (status == 416) {
                    // Nothing left to send: the partial file may already be complete.
                    connection.disconnect();
                    if (part.isFile() && manifest.sha256.equals(sha256(part))) {
                        return promote(part, apk);
                    }
                    deleteOrThrow(part);
                    continue;
                } else {
                    throw new IOException("Update download returned HTTP " + status + ".");
                }

                long remaining = connection.getContentLengthLong();
                long total = remaining >= 0 ? offset + remaining : manifest.size;
                try (InputStream in = connection.getInputStream();
                     OutputStream out = new FileOutputStream(part, append)) {
                    copy(in, out, offset, total, progress, cancel);
                }
            } finally {
                connection.disconnect();
            }

            if (manifest.sha256.equals(sha256(part))) {
                return promote(part, apk);
            }
            deleteOrThrow(part);
            if (!append) {
                throw new IOException("The downloaded update did not match its checksum.");
            }
        }
        throw new IOException("The downloaded update did not match its checksum.");
    }

    /**
     * Deletes every downloaded or partial APK except the given version's. Pass 0 to delete all,
     * for example once the installed app is already at or past the newest release.
     */
    public void removeAllExcept(int keepVersionCode) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File file : files) {
            Matcher match = APK_NAME.matcher(file.getName());
            if (!match.matches()) continue;
            if (keepVersionCode > 0 && Integer.parseInt(match.group(1)) == keepVersionCode) continue;
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }

    /** Downloads the manifest text. Returns null when the repository has no release yet (404). */
    public static String fetchText(String url) throws IOException {
        HttpURLConnection connection = open(url, 0L);
        try {
            int status = connection.getResponseCode();
            if (status == HttpURLConnection.HTTP_NOT_FOUND) return null;
            if (status != HttpURLConnection.HTTP_OK) {
                throw new IOException("Update check returned HTTP " + status + ".");
            }
            try (InputStream in = connection.getInputStream()) {
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int read;
                while ((read = in.read(chunk)) != -1) {
                    if (buffer.size() + read > MAX_MANIFEST_BYTES) {
                        throw new IOException("Update manifest is too large.");
                    }
                    buffer.write(chunk, 0, read);
                }
                return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally {
            connection.disconnect();
        }
    }

    public static String sha256(File file) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException("SHA-256 is not available.", e);
        }
        try (InputStream in = new FileInputStream(file)) {
            byte[] chunk = new byte[64 * 1024];
            int read;
            while ((read = in.read(chunk)) != -1) digest.update(chunk, 0, read);
        }
        StringBuilder hex = new StringBuilder(64);
        for (byte b : digest.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    /**
     * Opens a GET request and follows redirects by hand. GitHub sends release downloads from
     * github.com to a separate file host, and following them here keeps the Range header and
     * refuses any hop that is not https.
     */
    private static HttpURLConnection open(String address, long rangeStart) throws IOException {
        String current = address;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            URL url = new URL(current);
            if (!"https".equals(url.getProtocol()) && !isLoopback(url)) {
                throw new IOException("Updates are only fetched over https.");
            }
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setRequestProperty("Accept", "application/octet-stream, application/json");
            connection.setRequestProperty("User-Agent", "CeCortex-Android-Updater");
            if (rangeStart > 0) connection.setRequestProperty("Range", "bytes=" + rangeStart + "-");

            int status = connection.getResponseCode();
            boolean redirect = status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
            if (!redirect) return connection;
            String location = connection.getHeaderField("Location");
            connection.disconnect();
            if (location == null || location.isEmpty()) {
                throw new IOException("Redirect without a Location header.");
            }
            current = new URL(url, location).toString();
        }
        throw new IOException("Too many redirects.");
    }

    /** Plain http is accepted only for 127.0.0.1 and localhost, which the tests use. */
    private static boolean isLoopback(URL url) {
        String host = url.getHost();
        return "http".equals(url.getProtocol()) && ("127.0.0.1".equals(host) || "localhost".equals(host));
    }

    private static long rangeStart(HttpURLConnection connection) {
        String header = connection.getHeaderField("Content-Range");
        if (header == null) return -1L;
        Matcher match = CONTENT_RANGE_START.matcher(header.trim());
        return match.find() ? Long.parseLong(match.group(1)) : -1L;
    }

    private static void copy(InputStream in, OutputStream out, long alreadyHave, long total,
                             Progress progress, CancelSignal cancel) throws IOException {
        byte[] chunk = new byte[64 * 1024];
        long received = alreadyHave;
        int read;
        if (progress != null) progress.onProgress(received, total);
        while ((read = in.read(chunk)) != -1) {
            if (cancel != null && cancel.isCancelled()) {
                out.flush();
                throw new CancelledException();
            }
            out.write(chunk, 0, read);
            received += read;
            if (progress != null) progress.onProgress(received, total);
        }
        out.flush();
    }

    private void ensureDir() throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("Could not create the update folder.");
        }
    }

    private static File promote(File part, File apk) throws IOException {
        if (!part.renameTo(apk)) {
            throw new IOException("Could not finish saving the update.");
        }
        return apk;
    }

    private static void deleteOrThrow(File file) throws IOException {
        if (file.exists() && !file.delete()) {
            throw new IOException("Could not remove " + file.getName() + ".");
        }
    }
}
