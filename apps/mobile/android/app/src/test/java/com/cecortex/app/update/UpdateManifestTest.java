package com.cecortex.app.update;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class UpdateManifestTest {

    private static final String PREFIX = "https://github.com/danrave1234/cecortex/releases/download/";
    private static final String SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    private static String manifest(String versionCode, String url, String sha) {
        return "{\"versionCode\":" + versionCode + ",\"versionName\":\"1.2.3\",\"url\":\"" + url
            + "\",\"sha256\":\"" + sha + "\",\"size\":2048,\"notes\":\"Faster wake word.\"}";
    }

    @Test
    public void parsesAValidManifest() {
        UpdateManifest m = UpdateManifest.parse(
            manifest("10203", PREFIX + "android-v1.2.3/cecortex-1.2.3.apk", SHA.toUpperCase()), PREFIX);
        assertEquals(10203, m.versionCode);
        assertEquals("1.2.3", m.versionName);
        assertEquals(SHA, m.sha256);
        assertEquals(2048L, m.size);
        assertEquals("Faster wake word.", m.notes);
        assertTrue(m.isNewerThan(10202));
        assertFalse(m.isNewerThan(10203));
        assertFalse(m.isNewerThan(20000));
    }

    @Test
    public void refusesAnApkOutsideThisRepositorysReleases() {
        assertThrows(IllegalArgumentException.class, () -> UpdateManifest.parse(
            manifest("2", "https://example.com/cecortex.apk", SHA), PREFIX));
        assertThrows(IllegalArgumentException.class, () -> UpdateManifest.parse(
            manifest("2", "https://github.com/someone-else/cecortex/releases/download/x.apk", SHA), PREFIX));
    }

    @Test
    public void refusesMissingOrMalformedFields() {
        String url = PREFIX + "android-v1.0.0/cecortex-1.0.0.apk";
        assertThrows(IllegalArgumentException.class, () -> UpdateManifest.parse("", PREFIX));
        assertThrows(IllegalArgumentException.class, () -> UpdateManifest.parse(null, PREFIX));
        assertThrows(IllegalArgumentException.class, () -> UpdateManifest.parse("not json", PREFIX));
        assertThrows(IllegalArgumentException.class, () -> UpdateManifest.parse(manifest("0", url, SHA), PREFIX));
        assertThrows(IllegalArgumentException.class, () -> UpdateManifest.parse(manifest("-4", url, SHA), PREFIX));
        assertThrows(IllegalArgumentException.class, () -> UpdateManifest.parse(manifest("3", url, "abc"), PREFIX));
        assertThrows(IllegalArgumentException.class, () -> UpdateManifest.parse(manifest("3", url, SHA), ""));
    }
}
