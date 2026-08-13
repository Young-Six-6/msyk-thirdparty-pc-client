package com.youngsix.msyk;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Locale;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class SecureLoginStore {
    private static final String PREFS = "secure_login";
    private static final String KEY_ALIAS = "msyk_saved_password_v1";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";

    private final SharedPreferences preferences;

    SecureLoginStore(Context context) {
        preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    JSONObject get() throws Exception {
        JSONArray storedProfiles = readStoredProfiles();
        if (storedProfiles.length() == 0) return null;

        JSONArray profiles = new JSONArray();
        for (int index = 0; index < storedProfiles.length(); index++) {
            JSONObject stored = storedProfiles.optJSONObject(index);
            if (stored == null) continue;
            String loginMode = "id".equals(stored.optString("loginMode")) ? "id" : "password";
            JSONObject profile = new JSONObject()
                    .put("profileId", stored.optString("profileId", profileId(stored)))
                    .put("loginMode", loginMode)
                    .put("username", stored.optString("username", ""))
                    .put("userId", stored.optString("userId", ""))
                    .put("password", "id".equals(loginMode)
                            ? "" : decrypt(stored.optString("password", "")))
                    .put("macAddress", stored.optString("macAddress", ""));
            profiles.put(profile);
        }
        if (profiles.length() == 0) return null;

        String selectedProfileId = preferences.getString("selectedProfileId", "");
        if (selectedProfileId == null || selectedProfileId.isEmpty()) {
            selectedProfileId = profiles.getJSONObject(0).optString("profileId", "");
        }
        return new JSONObject()
                .put("profiles", profiles)
                .put("selectedProfileId", selectedProfileId);
    }

    void set(JSONObject payload) throws Exception {
        JSONArray profiles = readStoredProfiles();
        String profileIdToRemove = payload.optString("profileId", "");
        if ("remove".equals(payload.optString("action", ""))
                || !payload.optBoolean("remember", false)) {
            if (!profileIdToRemove.isEmpty()) profiles = withoutProfiles(
                    profiles, profileIdToRemove, "");
            saveProfiles(profiles, profiles.length() > 0
                    ? profiles.getJSONObject(0).optString("profileId", "") : "");
            return;
        }

        String loginMode = "id".equals(payload.optString("loginMode", "password"))
                ? "id" : "password";
        JSONObject profile = new JSONObject()
                .put("loginMode", loginMode)
                .put("username", "id".equals(loginMode) ? "" : payload.optString("username", ""))
                .put("userId", "id".equals(loginMode) ? payload.optString("userId", "") : "")
                .put("password", "id".equals(loginMode)
                        ? "" : encrypt(payload.optString("password", "")))
                .put("macAddress", payload.optString("macAddress", ""));
        String nextProfileId = profileId(profile);
        if (nextProfileId.endsWith(":")) throw new IllegalArgumentException("登录账号不能为空");
        profile.put("profileId", nextProfileId);

        profiles = withoutProfiles(
                profiles, nextProfileId, payload.optString("previousProfileId", ""));
        profiles.put(profile);
        saveProfiles(profiles, nextProfileId);
    }

    private JSONArray readStoredProfiles() throws Exception {
        String rawProfiles = preferences.getString("profiles", "");
        if (rawProfiles != null && !rawProfiles.isEmpty()) return new JSONArray(rawProfiles);

        String loginMode = "id".equals(preferences.getString("loginMode", "password"))
                ? "id" : "password";
        String username = preferences.getString("username", "");
        String userId = preferences.getString("userId", "");
        String password = preferences.getString("password", "");
        JSONObject legacy = new JSONObject()
                .put("loginMode", loginMode)
                .put("username", username == null ? "" : username)
                .put("userId", userId == null ? "" : userId)
                .put("password", password == null ? "" : password)
                .put("macAddress", preferences.getString("macAddress", ""));
        String legacyId = profileId(legacy);
        if (legacyId.endsWith(":") || (!"id".equals(loginMode) && legacy.optString("password").isEmpty())) {
            return new JSONArray();
        }
        legacy.put("profileId", legacyId);
        return new JSONArray().put(legacy);
    }

    private JSONArray withoutProfiles(JSONArray profiles, String profileId, String previousProfileId) {
        JSONArray filtered = new JSONArray();
        for (int index = 0; index < profiles.length(); index++) {
            JSONObject profile = profiles.optJSONObject(index);
            if (profile == null) continue;
            String currentId = profile.optString("profileId", profileId(profile));
            if (currentId.equals(profileId) || (!previousProfileId.isEmpty()
                    && currentId.equals(previousProfileId))) continue;
            filtered.put(profile);
        }
        return filtered;
    }

    private void saveProfiles(JSONArray profiles, String selectedProfileId) {
        if (profiles.length() == 0) {
            preferences.edit().clear().apply();
            return;
        }
        preferences.edit()
                .putString("profiles", profiles.toString())
                .putString("selectedProfileId", selectedProfileId)
                .remove("loginMode")
                .remove("username")
                .remove("userId")
                .remove("password")
                .remove("macAddress")
                .apply();
    }

    private String profileId(JSONObject profile) {
        String loginMode = "id".equals(profile.optString("loginMode")) ? "id" : "password";
        String identity = "id".equals(loginMode)
                ? profile.optString("userId", "") : profile.optString("username", "");
        return loginMode + ":" + identity.trim().toLowerCase(Locale.ROOT);
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) keyStore.getEntry(KEY_ALIAS, null)).getSecretKey();
        }

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return generator.generateKey();
    }

    private String encrypt(String value) throws Exception {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        ByteBuffer output = ByteBuffer.allocate(4 + iv.length + encrypted.length);
        output.putInt(iv.length).put(iv).put(encrypted);
        return Base64.encodeToString(output.array(), Base64.NO_WRAP);
    }

    private String decrypt(String encoded) throws Exception {
        ByteBuffer input = ByteBuffer.wrap(Base64.decode(encoded, Base64.NO_WRAP));
        int ivLength = input.getInt();
        if (ivLength < 12 || ivLength > 32 || input.remaining() <= ivLength) {
            throw new IllegalArgumentException("保存的密码数据无效");
        }
        byte[] iv = new byte[ivLength];
        byte[] encrypted = new byte[input.remaining() - ivLength];
        input.get(iv).get(encrypted);

        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
    }
}
