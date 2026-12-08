package com.cecortex.app.update;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okio.Buffer;

/** Runs the downloader against a local HTTP server that serves a fake APK. */
public class UpdateDownloaderTest {

    @Rule
    public TemporaryFolder temp = new TemporaryFolder();

    private MockWebServer server;
    private String base;
    private byte[] apkBytes;
    private boolean honourRange = true;
    /** The Range header of each request to the APK, or "none". */
    private final List<String> rangeRequests = Collections.synchronizedList(new ArrayList<>());
    private final List<Long> bytesServed = Collections.synchronizedList(new ArrayList<>());

    @Before
    public void startServer() throws IOException {
        apkBytes = new byte[300 * 1024];
        new Random(42).nextBytes(apkBytes);

        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                String path = request.getPath() == null ? "" : request.getPath();
                if (path.equals("/redirect/app.apk")) {
                    // GitHub answers release downloads with a redirect to its file host.
                    return new MockResponse().setResponseCode(302).setHeader("Location", "/download/app.apk");
                }
                if (!path.equals("/download/app.apk")) {
                    return new MockResponse().setResponseCode(404);
                }
                String range = request.getHeader("Range");
                rangeRequests.add(range == null ? "none" : range);
                int start = 0;
                if (honourRange && range != null && range.startsWith("bytes=")) {
                    start = Integer.parseInt(range.substring(6, range.indexOf('-')));
                }
                if (start >= apkBytes.length) {
                    return new MockResponse().setResponseCode(416);
                }
                int length = apkBytes.length - start;
                bytesServed.add((long) length);
                MockResponse response = new MockResponse()
                    .setBody(new Buffer().write(apkBytes, start, length));
                if (start > 0) {
                    response.setResponseCode(206).setHeader("Content-Range",
                        "bytes " + start + "-" + (apkBytes.length - 1) + "/" + apkBytes.length);
                }
                return response;
            }
        });
        server.start(InetAddress.getByName("127.0.0.1"), 0);
        base = "http://127.0.0.1:" + server.getPort() + "/";
    }

    @After
    public void stopServer() throws IOException {
        server.shutdown();
    }

    private UpdateManifest manifest(String path, String sha) {
        String json = "{\"versionCode\":7,\"versionName\":\"0.7.0\",\"url\":\"" + base + path
            + "\",\"sha256\":\"" + sha + "\",\"size\":" + apkBytes.length + "}";
        return UpdateManifest.parse(json, base);
    }

    private UpdateManifest manifest() throws Exception {
        return manifest("download/app.apk", sha256(apkBytes));
    }

    private static String sha256(byte[] bytes) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    private void writePart(UpdateDownloader downloader, UpdateManifest m, byte[] bytes, int count) throws IOException {
        File part = downloader.partFile(m);
        part.getParentFile().mkdirs();
        try (FileOutputStream out = new FileOutputStream(part)) {
            out.write(bytes, 0, count);
        }
    }

    @Test
    public void downloadsAndVerifiesAFreshUpdate() throws Exception {
        UpdateDownloader downloader = new UpdateDownloader(temp.newFolder("updates"));
        UpdateManifest m = manifest();

        File apk = downloader.download(m, null, null);

        assertArrayEquals(apkBytes, Files.readAllBytes(apk.toPath()));
        assertFalse(downloader.partFile(m).exists());
        assertEquals(Collections.singletonList("none"), rangeRequests);
    }

    @Test
    public void reusesAFinishedDownloadWithoutTheNetwork() throws Exception {
        UpdateDownloader downloader = new UpdateDownloader(temp.newFolder("updates"));
        UpdateManifest m = manifest();
        downloader.download(m, null, null);
        rangeRequests.clear();

        assertTrue(downloader.isReady(m));
        File again = downloader.download(m, null, null);

        assertArrayEquals(apkBytes, Files.readAllBytes(again.toPath()));
        assertTrue("A finished download must not be fetched again", rangeRequests.isEmpty());
    }

    @Test
    public void resumesAnInterruptedDownloadFromWhereItStopped() throws Exception {
        UpdateDownloader downloader = new UpdateDownloader(temp.newFolder("updates"));
        UpdateManifest m = manifest();
        int kept = 100 * 1024;
        writePart(downloader, m, apkBytes, kept);

        File apk = downloader.download(m, null, null);

        assertArrayEquals(apkBytes, Files.readAllBytes(apk.toPath()));
        assertEquals(Collections.singletonList("bytes=" + kept + "-"), rangeRequests);
        assertEquals(Collections.singletonList((long) (apkBytes.length - kept)), bytesServed);
    }

    @Test
    public void cancellingKeepsThePartialFileAndTheNextAttemptContinues() throws Exception {
        UpdateDownloader downloader = new UpdateDownloader(temp.newFolder("updates"));
        UpdateManifest m = manifest();
        AtomicBoolean cancel = new AtomicBoolean(false);

        assertThrows(UpdateDownloader.CancelledException.class, () -> downloader.download(m,
            (received, total) -> {
                if (received >= 128 * 1024) cancel.set(true);
            },
            cancel::get));
        long partial = downloader.partFile(m).length();
        assertTrue(partial > 0 && partial < apkBytes.length);
        assertEquals(partial, downloader.bytesOnDisk(m));

        File apk = downloader.download(m, null, null);

        assertArrayEquals(apkBytes, Files.readAllBytes(apk.toPath()));
        assertEquals("bytes=" + partial + "-", rangeRequests.get(rangeRequests.size() - 1));
    }

    @Test
    public void followsRedirectsAndKeepsTheRange() throws Exception {
        UpdateDownloader downloader = new UpdateDownloader(temp.newFolder("updates"));
        UpdateManifest m = manifest("redirect/app.apk", sha256(apkBytes));
        writePart(downloader, m, apkBytes, 50_000);

        File apk = downloader.download(m, null, null);

        assertArrayEquals(apkBytes, Files.readAllBytes(apk.toPath()));
        assertEquals(Collections.singletonList("bytes=50000-"), rangeRequests);
    }

    @Test
    public void startsOverWhenTheServerIgnoresTheRange() throws Exception {
        honourRange = false;
        UpdateDownloader downloader = new UpdateDownloader(temp.newFolder("updates"));
        UpdateManifest m = manifest();
        writePart(downloader, m, apkBytes, 10_000);

        File apk = downloader.download(m, null, null);

        assertArrayEquals(apkBytes, Files.readAllBytes(apk.toPath()));
        assertEquals(Collections.singletonList((long) apkBytes.length), bytesServed);
    }

    @Test
    public void replacesADamagedPartialFile() throws Exception {
        UpdateDownloader downloader = new UpdateDownloader(temp.newFolder("updates"));
        UpdateManifest m = manifest();
        byte[] garbage = new byte[20_000];
        new Random(7).nextBytes(garbage);
        writePart(downloader, m, garbage, garbage.length);

        File apk = downloader.download(m, null, null);

        assertArrayEquals(apkBytes, Files.readAllBytes(apk.toPath()));
        assertEquals("none", rangeRequests.get(rangeRequests.size() - 1));
    }

    @Test
    public void completesAPartialFileThatAlreadyHoldsEveryByte() throws Exception {
        UpdateDownloader downloader = new UpdateDownloader(temp.newFolder("updates"));
        UpdateManifest m = manifest();
        writePart(downloader, m, apkBytes, apkBytes.length);

        File apk = downloader.download(m, null, null);

        assertArrayEquals(apkBytes, Files.readAllBytes(apk.toPath()));
        assertTrue(bytesServed.isEmpty());
    }

    @Test
    public void refusesAFileThatDoesNotMatchTheChecksum() throws Exception {
        UpdateDownloader downloader = new UpdateDownloader(temp.newFolder("updates"));
        UpdateManifest m = manifest("download/app.apk", sha256(new byte[] {1, 2, 3}));

        assertThrows(IOException.class, () -> downloader.download(m, null, null));
        assertFalse(downloader.apkFile(m).exists());
        assertFalse(downloader.partFile(m).exists());
    }

    @Test
    public void removesDownloadsOfOtherVersions() throws Exception {
        File dir = temp.newFolder("updates");
        for (String name : new String[] {"cecortex-5.apk", "cecortex-6.apk.part", "cecortex-7.apk", "notes.txt"}) {
            assertTrue(new File(dir, name).createNewFile());
        }
        UpdateDownloader downloader = new UpdateDownloader(dir);

        downloader.removeAllExcept(7);
        assertTrue(new File(dir, "cecortex-7.apk").exists());
        assertFalse(new File(dir, "cecortex-5.apk").exists());
        assertFalse(new File(dir, "cecortex-6.apk.part").exists());
        assertTrue("Unrelated files are left alone", new File(dir, "notes.txt").exists());

        downloader.removeAllExcept(0);
        assertFalse(new File(dir, "cecortex-7.apk").exists());
    }

    @Test
    public void reportsNoReleaseAsNull() throws Exception {
        assertNull(UpdateDownloader.fetchText(base + "missing/update.json"));
    }

    @Test
    public void refusesPlainHttpToOtherHosts() {
        assertThrows(IOException.class, () -> UpdateDownloader.fetchText("http://example.com/update.json"));
    }
}
