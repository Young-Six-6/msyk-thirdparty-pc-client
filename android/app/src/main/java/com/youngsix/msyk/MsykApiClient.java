package com.youngsix.msyk;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.StringReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.TreeMap;
import java.util.UUID;
import java.util.zip.GZIPInputStream;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserFactory;

final class MsykApiClient {
    private static final String BASE_URL = "https://padapp.msyk.cn";
    private static final String STUDY_CENTER_URL = "https://learningapp.msyk.cn";
    private static final String SECRET_KEY = "DxlE8wwbZt8Y2ULQfgGywAgZfJl82G9S";
    private static final String PUBLIC_KEY64 =
            "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAj7YWxpOwulFyf+zQU77Y2cd9chZUMfiwokgUaigyeD8ac5E8LQpVHWzkm+1CuzH0GxTCWvAUVHWfefOEe4AThk4AbFBNCXqB+MqofroED6Uec1jrLGNcql9IWX3CN2J6mqJQ8QLB/xPg/7FUTmd8KtGPrtOrKKP64BM5cqaB1xCc4xmQTuWvtK9fRei6LVTHZyH0Ui7nP/TSF3PJV3ywMlkkQxKi8JBkz1fx1ZO5TVLYRKxzMQdeD6whq+kOsSXhlLIiC/Y8skdBJmsBWDMfQXxtMr5CyFbVMrG+lip/V5n22EdigHcLOmFW9nnB+sgiifLHeXx951lcTmaGy4uChQIDAQAB";
    private static final String USER_AGENT = "okhttp/3.12.1";
    private static final String OSS_BUCKET = "msyk";
    private static final String OSS_ENDPOINT = "oss-cn-shanghai.aliyuncs.com";
    private static final String OSS_PUBLIC_BASE = "https://msyk.wpstatic.cn/";
    private static final int MAX_UPLOAD_BASE64_LENGTH = 80 * 1024 * 1024;
    private static final int MAX_TOOLKIT_FILE_BYTES = 50 * 1024 * 1024;
    private static final long PENDING_UPLOAD_TTL_MS = 5 * 60 * 1000L;

    private final SharedPreferences preferences;
    private final SecureLoginStore secureLoginStore;
    private final Context context;
    private final Map<String, PendingUpload> pendingUploads = new LinkedHashMap<>();
    private JSONObject session;
    private boolean alwaysEmptySign;

    MsykApiClient(Context context) {
        this.context = context;
        preferences = context.getSharedPreferences("msyk_native", Context.MODE_PRIVATE);
        secureLoginStore = new SecureLoginStore(context);
        session = parseObject(preferences.getString("session", ""));
        if (session == null) session = new JSONObject();
        alwaysEmptySign = false;
    }

    boolean hasSession() {
        return (!sessionValue("sessionSign").isEmpty() || "id".equals(sessionValue("loginMode")))
                && !sessionValue("studentId").isEmpty()
                && !sessionValue("unitId").isEmpty();
    }

    Object invoke(String method, JSONObject payload) throws Exception {
        switch (method) {
            case "openExternal":
                return openExternal(payload);
            case "apiLogin":
                return login(payload);
            case "apiGetSession":
                return ok(new JSONObject(session.toString()));
            case "apiLogout":
                session = new JSONObject();
                preferences.edit().remove("session").apply();
                return ok(null);
            case "getSavedLogin":
                return ok(secureLoginStore.get());
            case "setSavedLogin":
                secureLoginStore.set(payload);
                return ok(null);
            case "changePassword":
                return changePassword(payload);
            case "debugGet":
                return preferences.getBoolean("debugMode", false);
            case "debugSet":
                boolean enabled = payload.optBoolean("enabled", false);
                preferences.edit().putBoolean("debugMode", enabled).apply();
                return enabled;
            case "trustServerGet":
                return preferences.getBoolean("trustServer", false);
            case "trustServerSet":
                boolean trustServer = payload.optBoolean("enabled", false);
                preferences.edit().putBoolean("trustServer", trustServer).apply();
                return trustServer;
            case "alwaysEmptySignGet":
                return alwaysEmptySign;
            case "alwaysEmptySignSet":
                alwaysEmptySign = payload.optBoolean("enabled", false);
                return alwaysEmptySign;
            case "homeStats":
                return wrap(postSigned("/ws/student/statisticUsedInfo", params(
                        "studentId", requireSession("studentId"))));
            case "hwSubjects":
                return wrap(postSigned("/ws/student/homework/studentHomework/searchSubjectInfo", params(
                        "studentId", requireSession("studentId"),
                        "unitId", requireSession("unitId"))));
            case "hwList":
                return homeworkList(payload);
            case "withdrawHomework":
                return withdrawHomework(payload);
            case "scoreHomeworkTrend":
                return studentScoreGraph(payload);
            case "scoreHomeworkList":
                return studentScoreList(payload);
            case "scoreTestList":
                return studentTestScoreList(payload);
            case "studyCircleList":
                return studyCircleList(payload);
            case "studyCircleAuthority":
                return studyCircleAuthority(payload);
            case "studyCircleProjects":
                return studyCircleProjects(payload);
            case "studyCircleCases":
                return studyCircleCases(payload);
            case "studyCircleCaseDetail":
                return studyCircleCaseDetail(payload);
            case "studyCircleCasePraise":
                return studyCircleCasePraise(payload);
            case "studyCircleProjectDetail":
                return studyCircleProjectDetail(payload);
            case "studyCircleProjectChat":
                return studyCircleProjectChat(payload);
            case "studyCircleProjectSend":
                return studyCircleProjectSend(payload);
            case "studyCircleProjectSummary":
                return studyCircleProjectSummary(payload);
            case "studyCircleProjectState":
                return studyCircleProjectState(payload);
            case "studyCircleProjectResultSave":
                return studyCircleProjectResultSave(payload);
            case "studyCircleDetail":
                return studyCircleDetail(payload);
            case "studyCircleChat":
                return studyCircleChat(payload);
            case "studyCircleAddQuestion":
                return studyCircleAddQuestion(payload);
            case "studyCircleAddReply":
                return studyCircleAddReply(payload);
            case "studyCirclePraise":
                return studyCirclePraise(payload);
            case "studyCircleSetPublic":
                return studyCircleSetPublic(payload);
            case "studyCircleEnd":
                return studyCircleEnd(payload);
            case "studyCircleDelete":
                return studyCircleDelete(payload);
            case "systemExerciseHistory":
                return systemExerciseHistory(payload);
            case "systemExerciseMonthStats":
                return systemExerciseMonthStats(payload);
            case "systemExerciseHistoryStats":
                return systemExerciseHistoryStats(payload);
            case "systemExerciseSubjects":
                return systemExerciseSubjects(payload);
            case "systemExerciseEditions":
                return systemExerciseEditions(payload);
            case "systemExerciseBooks":
                return systemExerciseBooks(payload);
            case "systemExerciseDefaultBook":
                return systemExerciseDefaultBook(payload);
            case "systemExerciseNodes":
                return systemExerciseNodes(payload);
            case "systemExerciseSaveHistory":
                return systemExerciseSaveHistory(payload);
            case "systemExerciseStart":
                return systemExerciseStart(payload);
            case "systemExerciseSubmit":
                return systemExerciseSubmit(payload);
            case "systemExerciseDetail":
                return systemExerciseDetail(payload);
            case "systemExerciseQuestionUrl":
                return systemExerciseQuestionUrl(payload);
            case "schoolExerciseAccess":
                return schoolExerciseAccess(payload);
            case "schoolExerciseBooks":
                return schoolExerciseBooks(payload);
            case "schoolExerciseChapters":
                return schoolExerciseChapters(payload);
            case "schoolExerciseQuestions":
                return schoolExerciseQuestions(payload);
            case "schoolExerciseSaveResult":
                return schoolExerciseSaveResult(payload);
            case "schoolExerciseQuestionUrl":
                return schoolExerciseQuestionUrl(payload);
            case "uploadStudyCircleMediaStart":
                payload.put("uploadTarget", "studyCircle");
                return startHomeworkMediaUpload(payload);
            case "uploadStudyCircleMediaChunk":
                return appendHomeworkMediaChunk(payload);
            case "uploadStudyCircleMediaFinish":
                return finishHomeworkMediaUpload(payload);
            case "hwStatus":
                return homeworkStatus(payload);
            case "hwPptInfo":
                return wrap(postSigned("/ws/student/homework/studentHomework/homeworkPPTInfo", params(
                        "pptResourceId", required(payload, "pptResourceId"),
                        "resSource", value(payload, "resSource", "1"))));
            case "hwCardPreviewUrl":
                return cardPreviewUrl(payload);
            case "checkHomeworkEndTime":
                return wrap(postSigned("/ws/student/homework/studentHomework/checkHomeworkEndTime", params(
                        "homeworkId", required(payload, "homeworkId"),
                        "unitId", value(payload, "unitId", requireSession("unitId")))));
            case "getHomeworkCardInfo":
                return homeworkCardInfo(payload);
            case "getCorrectAnswers":
                return correctAnswers(payload);
            case "ossToolkitLoad":
                return ossToolkitLoad(payload);
            case "ossToolkitReplace":
                return replaceOssToolkitImage(payload);
            case "ossToolkitReplaceStart":
                payload.put("uploadTarget", "ossToolkit");
                return startHomeworkMediaUpload(payload);
            case "ossToolkitReplaceChunk":
                return appendHomeworkMediaChunk(payload);
            case "ossToolkitReplaceFinish":
                return finishHomeworkMediaUpload(payload);
            case "ossToolkitCheck":
                return checkOssToolkitImage(payload);
            case "ossToolkitDownload":
                return downloadOssToolkitImage(payload);
            case "getHomeworkTime":
                return wrap(postSigned("/ws/common/homework/homeworkStatus/getTime", params(
                        "homeworkId", required(payload, "homeworkId"),
                        "studentId", value(payload, "studentId", requireSession("studentId")),
                        "unitId", value(payload, "unitId", requireSession("unitId")))));
            case "saveCardAnswer":
                return saveCardAnswer(payload);
            case "saveCardAnswerObjectives":
                return saveCardAnswerObjectives(payload);
            case "addStudentExplainSign":
                return wrap(postSigned("/ws/student/homeworkChecked/addStudentExplainSign", params(
                        "studentId", value(payload, "studentId", requireSession("studentId")),
                        "homeworkId", required(payload, "homeworkId"),
                        "homeworkResourceIds", value(payload, "homeworkResourceIds", "[]"),
                        "unitId", value(payload, "unitId", requireSession("unitId")))));
            case "uploadHomeworkMedia":
                return uploadHomeworkMedia(payload);
            case "uploadHomeworkMediaStart":
                return startHomeworkMediaUpload(payload);
            case "uploadHomeworkMediaChunk":
                return appendHomeworkMediaChunk(payload);
            case "uploadHomeworkMediaFinish":
                return finishHomeworkMediaUpload(payload);
            case "removeCardAnswer":
                return removeCardAnswer(payload);
            case "submitReadTime":
                return submitReadTime(payload);
            case "submitReadCountTime":
                return submitReadCountTime(payload);
            default:
                return failure(404, "Android API 未实现: " + method);
        }
    }

    private JSONObject openExternal(JSONObject payload) throws Exception {
        String value = required(payload, "url").trim();
        Uri uri = Uri.parse(value);
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null) {
            throw new IllegalArgumentException("仅允许打开 HTTPS 链接");
        }
        context.startActivity(new Intent(Intent.ACTION_VIEW, uri));
        return ok(null);
    }

    private JSONObject login(JSONObject payload) throws Exception {
        if ("id".equals(payload.optString("loginMode", "password"))) {
            return anhuiPadLogin(payload);
        }

        String userName = required(payload, "userName");
        String password = required(payload, "password");
        String macAddress = value(payload, "macAddress", "02:00:00:00:00:00");
        String sn = value(payload, "sn", "unknown");
        String versionCode = value(payload, "versionCode", "35");

        Map<String, String> loginParams = params(
                "userName", userName,
                "auth", md5Hex(userName + password + "HHOO"),
                "macAddress", macAddress,
                "sn", sn,
                "versionCode", versionCode);
        String salt = String.valueOf(System.currentTimeMillis());
        Map<String, String> form = new LinkedHashMap<>(loginParams);
        form.put("salt", salt);
        form.put("sign", "");
        form.put("key", buildKey(loginParams, salt, ""));

        ApiResponse response = request(BASE_URL + "/ws/app/padLogin", "POST", form, null);
        JSONObject data = requireBusiness(response, "登录");
        JSONObject nested = data.optJSONObject("data");
        String serverSign = firstNonEmpty(
                data.optString("serverSign", ""),
                data.optString("sign", ""),
                nested == null ? "" : nested.optString("serverSign", ""),
                nested == null ? "" : nested.optString("sign", ""));
        JSONObject info = data.optJSONObject("InfoMap");
        if (info == null) info = data.optJSONObject("infoMap");
        if (info == null && nested != null) info = nested.optJSONObject("InfoMap");
        if (info == null && nested != null) info = nested.optJSONObject("infoMap");
        if (info == null) info = new JSONObject();

        String studentId = firstNonEmpty(
                info.optString("id", ""),
                data.optString("studentId", ""),
                nested == null ? "" : nested.optString("studentId", ""),
                data.optString("userId", ""));
        String unitId = firstNonEmpty(
                info.optString("unitId", ""),
                data.optString("unitId", ""),
                nested == null ? "" : nested.optString("unitId", ""),
                data.optString("schoolId", ""));
        if (studentId.isEmpty() || unitId.isEmpty()) {
            throw new IllegalStateException("登录响应缺少 studentId/unitId");
        }

        SessionSignResult trustResult = resolveServerSessionSign(
                data, nested, info, serverSign, studentId,
                preferences.getBoolean("trustServer", false));

        session = new JSONObject()
                .put("sessionSign", trustResult.sessionSign)
                .put("studentId", studentId)
                .put("unitId", unitId)
                .put("schoolId", firstNonEmpty(data.optString("schoolId", ""), unitId))
                .put("schoolName", firstNonEmpty(
                        info.optString("schoolName", ""),
                        data.optString("schoolName", ""),
                        nested == null ? "" : nested.optString("schoolName", "")))
                .put("classId", firstNonEmpty(
                        info.optString("classId", ""),
                        info.optString("groupId", ""),
                        data.optString("classId", ""),
                        data.optString("groupId", ""),
                        nested == null ? "" : nested.optString("classId", ""),
                        nested == null ? "" : nested.optString("groupId", "")))
                .put("className", firstNonEmpty(
                        info.optString("groupName", ""),
                        info.optString("className", ""),
                        data.optString("groupName", ""),
                        data.optString("className", ""),
                        nested == null ? "" : nested.optString("groupName", ""),
                        nested == null ? "" : nested.optString("className", "")))
                .put("ip", data.optString("ip", ""))
                .put("userName", firstNonEmpty(info.optString("userName", ""), userName))
                .put("realName", firstNonEmpty(info.optString("realName", ""), data.optString("realName", "")))
                .put("gradeCode", firstNonEmpty(
                        info.optString("gradeCode", ""), data.optString("gradeCode", ""),
                        nested == null ? "" : nested.optString("gradeCode", "")))
                .put("gradeName", firstNonEmpty(
                        info.optString("gradeName", ""), info.optString("gredeName", ""),
                        data.optString("gradeName", ""), data.optString("gredeName", ""),
                        nested == null ? "" : nested.optString("gradeName", ""),
                        nested == null ? "" : nested.optString("gredeName", "")))
                .put("loginMode", "password")
                .put("macAddress", macAddress)
                .put("sn", sn)
                .put("versionCode", versionCode)
                .put("serverTrustBypass", trustResult.bypassed)
                .put("serverTrustWarning", trustResult.warning);
        preferences.edit().putString("session", session.toString()).apply();
        return ok(new JSONObject(session.toString()));
    }

    private JSONObject anhuiPadLogin(JSONObject payload) throws Exception {
        String userId = required(payload, "userId");
        String macAddress = value(payload, "macAddress", "02:00:00:00:00:00");
        String versionCode = value(payload, "versionCode", String.valueOf(Build.VERSION.SDK_INT));
        String sn = value(payload, "sn", "unknown");

        Map<String, String> loginParams = params(
                "userId", userId,
                "macAddress", macAddress,
                "versionCode", versionCode,
                "sn", sn);
        String salt = String.valueOf(System.currentTimeMillis());
        Map<String, String> form = new LinkedHashMap<>(loginParams);
        form.put("salt", salt);
        form.put("sign", "");
        form.put("key", buildKey(loginParams, salt, ""));

        ApiResponse response = request(
                BASE_URL + "/ws/app/anhuiPadLogin",
                "POST",
                form,
                null);
        JSONObject data = requireBusiness(response, "ID 登录");
        JSONObject nested = data.optJSONObject("data");
        JSONObject info = data.optJSONObject("InfoMap");
        if (info == null) info = data.optJSONObject("infoMap");
        if (info == null && nested != null) info = nested.optJSONObject("InfoMap");
        if (info == null && nested != null) info = nested.optJSONObject("infoMap");
        if (info == null) info = new JSONObject();

        String userTypeText = firstNonEmpty(
                info.optString("userType", ""),
                data.optString("userType", ""),
                nested == null ? "" : nested.optString("userType", ""));
        if (!userTypeText.isEmpty() && !"1".equals(userTypeText)) {
            throw new IllegalArgumentException("本应用仅支持学生账号，请使用学生账号登录");
        }

        String serverSign = firstNonEmpty(
                data.optString("serverSign", ""),
                data.optString("sign", ""),
                nested == null ? "" : nested.optString("serverSign", ""),
                nested == null ? "" : nested.optString("sign", ""));
        String studentId = firstNonEmpty(
                info.optString("id", ""),
                data.optString("studentId", ""),
                nested == null ? "" : nested.optString("studentId", ""),
                data.optString("userId", ""),
                nested == null ? "" : nested.optString("userId", ""),
                userId);
        String unitId = firstNonEmpty(
                info.optString("unitId", ""),
                data.optString("unitId", ""),
                nested == null ? "" : nested.optString("unitId", ""),
                data.optString("schoolId", ""),
                nested == null ? "" : nested.optString("schoolId", ""));
        if (studentId.isEmpty() || unitId.isEmpty()) {
            throw new IllegalStateException("ID 登录响应缺少 studentId/unitId");
        }

        SessionSignResult trustResult = serverSign.isEmpty()
                ? new SessionSignResult("", false, "")
                : resolveServerSessionSign(
                        data, nested, info, serverSign, studentId,
                        preferences.getBoolean("trustServer", false));
        session = new JSONObject()
                .put("sessionSign", trustResult.sessionSign)
                .put("studentId", studentId)
                .put("unitId", unitId)
                .put("schoolId", firstNonEmpty(
                        data.optString("schoolId", ""),
                        nested == null ? "" : nested.optString("schoolId", ""), unitId))
                .put("schoolName", firstNonEmpty(
                        info.optString("schoolName", ""), data.optString("schoolName", ""),
                        nested == null ? "" : nested.optString("schoolName", "")))
                .put("classId", firstNonEmpty(
                        info.optString("classId", ""), info.optString("groupId", ""),
                        data.optString("classId", ""), data.optString("groupId", ""),
                        nested == null ? "" : nested.optString("classId", ""),
                        nested == null ? "" : nested.optString("groupId", "")))
                .put("className", firstNonEmpty(
                        info.optString("groupName", ""), info.optString("className", ""),
                        data.optString("groupName", ""), data.optString("className", ""),
                        nested == null ? "" : nested.optString("groupName", ""),
                        nested == null ? "" : nested.optString("className", "")))
                .put("ip", firstNonEmpty(data.optString("ip", ""),
                        nested == null ? "" : nested.optString("ip", "")))
                .put("userName", firstNonEmpty(
                        info.optString("userName", ""), data.optString("userName", ""),
                        nested == null ? "" : nested.optString("userName", ""), userId))
                .put("realName", firstNonEmpty(
                        info.optString("realName", ""), data.optString("realName", ""),
                        nested == null ? "" : nested.optString("realName", "")))
                .put("userType", userTypeText.isEmpty() ? JSONObject.NULL : 1)
                .put("gradeCode", firstNonEmpty(
                        info.optString("gradeCode", ""), data.optString("gradeCode", ""),
                        nested == null ? "" : nested.optString("gradeCode", "")))
                .put("gradeName", firstNonEmpty(
                        info.optString("gradeName", ""), info.optString("gredeName", ""),
                        data.optString("gradeName", ""), data.optString("gredeName", ""),
                        nested == null ? "" : nested.optString("gradeName", ""),
                        nested == null ? "" : nested.optString("gredeName", "")))
                .put("loginMode", "id")
                .put("macAddress", macAddress)
                .put("sn", sn)
                .put("versionCode", versionCode)
                .put("serverTrustBypass", trustResult.bypassed)
                .put("serverTrustWarning", trustResult.warning);
        preferences.edit().putString("session", session.toString()).apply();
        return ok(new JSONObject(session.toString()));
    }

    private JSONObject homeworkList(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/homework/studentHomework/getHomeworkList", params(
                "studentId", requireSession("studentId"),
                "subjectCode", value(payload, "subjectCode", ""),
                "homeworkType", value(payload, "homeworkType", "-1"),
                "pageIndex", value(payload, "pageIndex", "1"),
                "pageSize", value(payload, "pageSize", "12"),
                "statu", value(payload, "statu", "1"),
                "homeworkName", value(payload, "homeworkName", ""),
                "unitId", requireSession("unitId"),
                "startTime", value(payload, "startTime", "0"),
                "endTime", value(payload, "endTime", "0"))));
    }

    private JSONObject changePassword(JSONObject payload) throws Exception {
        String newPassword = required(payload, "newPassword").trim();
        if (newPassword.length() < 6 || newPassword.length() > 18) {
            throw new IllegalArgumentException("新密码长度应为 6–18 位");
        }
        return wrap(postSigned("/ws/app/changePassword", params(
                "userId", value(payload, "userId", requireSession("studentId")),
                "newPassword", newPassword,
                "oldPassword", required(payload, "oldPassword").trim())));
    }

    private JSONObject withdrawHomework(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/homework/studentHomework/studentWithdrawHomework", params(
                "homeworkId", required(payload, "homeworkId"),
                "studentId", value(payload, "studentId", requireSession("studentId")),
                "unitId", value(payload, "unitId", requireSession("unitId")))));
    }

    private String exerciseGrade(JSONObject payload) {
        return value(payload, "gradeCode", sessionValue("gradeCode"));
    }

    private JSONObject systemExerciseHistory(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/exercise/doexercise/getDoExercisHistory", params(
                "studentId", requireSession("studentId"), "gradeCode", exerciseGrade(payload),
                "unitId", requireSession("unitId"))));
    }

    private JSONObject systemExerciseMonthStats(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/exercise/month", params(
                "studentId", requireSession("studentId"),
                "subjectCode", required(payload, "subjectCode"),
                "gradeCode", exerciseGrade(payload))));
    }

    private JSONObject systemExerciseHistoryStats(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/exercise/historyStatistics", params(
                "studentId", requireSession("studentId"),
                "subjectCode", required(payload, "subjectCode"),
                "gradeCode", exerciseGrade(payload),
                "pageNum", value(payload, "pageNum", "1"),
                "creationTime", value(payload, "creationTime", ""))));
    }

    private JSONObject systemExerciseSubjects(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/exercise/doexercise/getSubjectByUnitIdAndGradeCode", params(
                "unitId", requireSession("unitId"), "gradeCode", exerciseGrade(payload))));
    }

    private JSONObject systemExerciseEditions(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/brushTest/getZyBookByGradeAndSubject", params(
                "unitId", requireSession("unitId"), "gradeCode", exerciseGrade(payload),
                "subjectCode", required(payload, "subjectCode"))));
    }

    private JSONObject systemExerciseBooks(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/brushTest/getZyBookByEdition", params(
                "unitId", requireSession("unitId"), "edition", required(payload, "edition"),
                "gradeCode", exerciseGrade(payload), "subjectCode", required(payload, "subjectCode"))));
    }

    private JSONObject systemExerciseDefaultBook(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/exercise/doexercise/getDefaultzyBookAndTree", params(
                "unitId", requireSession("unitId"), "gradeCode", exerciseGrade(payload),
                "subjectCode", required(payload, "subjectCode"))));
    }

    private JSONObject systemExerciseNodes(JSONObject payload) throws Exception {
        if ("knowledge".equals(value(payload, "mode", "chapter"))) {
            return wrap(postSigned("/ws/teacher/courseware/ChapterAndKnowledge/selectKnowledgeBySubAndGra", params(
                    "unitId", requireSession("unitId"), "gradeCode", exerciseGrade(payload),
                    "subjectCode", required(payload, "subjectCode"), "parentId", value(payload, "parentId", ""))));
        }
        return wrap(postSigned("/ws/teacher/courseware/ChapterAndKnowledge/selectChapterByDirIdAndParentId", params(
                "dirId", required(payload, "dirId"), "parentId", value(payload, "parentId", ""))));
    }

    private JSONObject systemExerciseSaveHistory(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/exercise/doexercise/saveDoExercisHistory", params(
                "studentId", requireSession("studentId"), "subjectCode", required(payload, "subjectCode"),
                "gradeCode", exerciseGrade(payload), "bookId", value(payload, "bookId", ""),
                "bookName", value(payload, "bookName", ""))));
    }

    private JSONObject systemExerciseStart(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/exercise/doexercise/getQuestions", params(
                "studentId", requireSession("studentId"), "subjectCode", required(payload, "subjectCode"),
                "tagIds", required(payload, "tagIds"), "bookId", value(payload, "bookId", ""),
                "type", value(payload, "type", "1"), "nodeCodes", value(payload, "nodeCodes", ""),
                "gradeCode", exerciseGrade(payload))));
    }

    private JSONObject systemExerciseSubmit(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/homework/homeworkError/brushingSubmit", params(
                "questionIds", required(payload, "questionIds"), "studentId", requireSession("studentId"),
                "subjectCode", required(payload, "subjectCode"), "gradeCode", exerciseGrade(payload),
                "bookId", value(payload, "bookId", ""), "doTime", value(payload, "doTime", "0"),
                "teacherExamId", required(payload, "teacherExamId"))));
    }

    private JSONObject systemExerciseDetail(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/exercise/statistics", params(
                "id", required(payload, "id"))));
    }

    private JSONObject systemExerciseQuestionUrl(JSONObject payload) throws Exception {
        String questionId = required(payload, "questionId");
        String subjectCode = required(payload, "subjectCode");
        String studentId = requireSession("studentId");
        String classId = firstNonEmpty(sessionValue("classId"), sessionValue("groupId"));
        String unitId = requireSession("unitId");
        boolean showAnswer = "1".equals(value(payload, "showAnswer", "0"));
        String salt = String.valueOf(System.currentTimeMillis());
        String judgeAnswer = showAnswer ? "1" : "0";
        String source = showAnswer ? "1" : "0" + questionId + studentId + "1" + subjectCode
                + classId + unitId + "0" + judgeAnswer + "2" + salt + SECRET_KEY;
        Map<String, String> query = params(
                "showAnswer", showAnswer ? "1" : "0", "questionId", questionId, "studentId", studentId,
                "isFinished", "1", "subjectCode", subjectCode, "classId", classId,
                "auth", value(payload, "auth", ""), "unitId", unitId, "judgeAnswer", judgeAnswer,
                "type", "2", "salt", salt, "key", md5Hex(source));
        if (!showAnswer && !value(payload, "difficulty", "").isEmpty()) {
            query.put("difficulty", value(payload, "difficulty", ""));
        }
        return ok(new JSONObject().put("url",
                "https://www.msyk.cn/webview/question/singleDoErrorQuestion?" + encodeForm(query)));
    }

    private String schoolUnitId() {
        return firstNonEmpty(sessionValue("schoolId"), sessionValue("unitId"));
    }

    private JSONObject schoolExerciseAccess(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/schoolDoExercise/intoSchoolDoExercise", params(
                "subjectCodeList", value(payload, "subjectCodeList", "[]"), "unitId", schoolUnitId(),
                "userId", requireSession("studentId"), "gradeCode", exerciseGrade(payload))));
    }

    private JSONObject schoolExerciseBooks(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/schoolDoExercise/getSchoolBooks", params(
                "studentId", requireSession("studentId"), "unitId", schoolUnitId(),
                "gradeCode", exerciseGrade(payload), "subjectCode", required(payload, "subjectCode"))));
    }

    private JSONObject schoolExerciseChapters(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/schoolDoExercise/getSchoolDoexerciseTree", params(
                "codeLevel", value(payload, "codeLevel", "0"), "dirId", required(payload, "dirId"),
                "gradeCode", exerciseGrade(payload), "nodeCode", value(payload, "nodeCode", ""),
                "subjectCode", required(payload, "subjectCode"), "unitId", schoolUnitId(),
                "userId", requireSession("studentId"))));
    }

    private JSONObject schoolExerciseQuestions(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/schoolDoExercise/sequenceDoExercise", params(
                "studentId", requireSession("studentId"), "unitId", schoolUnitId(),
                "gradeCode", exerciseGrade(payload), "subjectCode", required(payload, "subjectCode"),
                "dirId", required(payload, "dirId"), "tagId", required(payload, "tagId"))));
    }

    private JSONObject schoolExerciseSaveResult(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/schoolDoExercise/saveOneDoExerciseResult", params(
                "doTime", value(payload, "doTime", "0"), "questionRef", value(payload, "questionRef", "[]"),
                "subjectCode", required(payload, "subjectCode"), "gradeCode", exerciseGrade(payload),
                "errorNnm", value(payload, "errorNum", "0"), "correctNum", value(payload, "correctNum", "0"),
                "studnetId", requireSession("studentId"), "dirId", required(payload, "dirId"))));
    }

    private JSONObject schoolExerciseQuestionUrl(JSONObject payload) throws Exception {
        Map<String, String> query = params(
                "questionId", required(payload, "questionId"),
                "showAnswer", value(payload, "showAnswer", "0"),
                "unitId", schoolUnitId(), "gradeCode", exerciseGrade(payload),
                "classId", firstNonEmpty(sessionValue("classId"), sessionValue("groupId")), "judgeAnswer", "0");
        if (!value(payload, "myAnswer", "").isEmpty()) query.put("myAnswer", value(payload, "myAnswer", ""));
        return ok(new JSONObject().put("url",
                "https://www.msyk.cn/webview/question/singleDoSchoolExercise?" + encodeForm(query)));
    }

    private JSONObject studentScoreGraph(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/teacher/scoreAnalysis/singleStuScoreGraph", params(
                "subjectCode", value(payload, "subjectCode", ""),
                "groupId", scoreGroupId(payload),
                "stuId", value(payload, "studentId", requireSession("studentId")),
                "teacherId", value(payload, "teacherId", ""),
                "startTime", value(payload, "startTime", ""),
                "endTime", value(payload, "endTime", ""),
                "rows", value(payload, "rows", "18"),
                "pageIndex", value(payload, "pageIndex", "1"),
                "unitId", value(payload, "unitId", requireSession("unitId")))));
    }

    private JSONObject studentScoreList(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/scoreAnalysis/transcript/transcriptlist", params(
                "subjectCode", value(payload, "subjectCode", ""),
                "studentId", value(payload, "studentId", requireSession("studentId")),
                "pagIndex", value(payload, "pageIndex", "1"),
                "pageSize", value(payload, "pageSize", "18"),
                "groupId", scoreGroupId(payload),
                "unitId", value(payload, "unitId", requireSession("unitId")))));
    }

    private JSONObject studentTestScoreList(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/onlineTest/doOnlineTest/showStudentTest", params(
                "subjectCode", value(payload, "subjectCode", ""),
                "userId", value(payload, "userId", requireSession("studentId")),
                "pageIndex", value(payload, "pageIndex", "1"),
                "pageSize", value(payload, "pageSize", "20"))));
    }

    private JSONObject studyCircleList(JSONObject payload) throws Exception {
        boolean mine = "mine".equals(value(payload, "scope", "square"));
        Map<String, String> form = params(
                "userId", requireSession("studentId"),
                "unitId", requireSession("unitId"),
                "subjectCode", value(payload, "subjectCode", ""),
                "startTime", value(payload, "startTime", ""),
                "endTime", value(payload, "endTime", ""),
                "pageIndex", value(payload, "pageIndex", "1"),
                "pageSize", value(payload, "pageSize", "20"));
        if (mine) {
            form.put("ownerType", "1");
            form.put("endQuestionType", value(payload, "endQuestionType", ""));
            form.put("onlyShowPublic", value(payload, "onlyShowPublic", ""));
        }
        String path = mine
                ? "/ws/submitQuestion/getSubmitQuestion"
                : "/ws/submitQuestion/getPublicSubmitQuestion";
        return wrap(request(STUDY_CENTER_URL + path, "POST", form, null));
    }

    private JSONObject studyCircleAuthority(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/submitQuestion/studentSubmitQuestionAuthority", "POST", params(
                "unitId", value(payload, "unitId", requireSession("unitId"))), null));
    }

    private JSONObject studyCircleProjects(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/teacher/project/studentGetProjectList", "POST", params(
                "userId", requireSession("studentId"),
                "subjectCode", value(payload, "subjectCode", ""),
                "projectType", value(payload, "projectType", "0"),
                "sortType", value(payload, "sortType", "0"),
                "pageIndex", value(payload, "pageIndex", "1"),
                "pageSize", value(payload, "pageSize", "18")), null));
    }

    private JSONObject studyCircleCases(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/typicalCase/teacher/listCase", "POST", params(
                "startTime", value(payload, "startTime", ""),
                "endTime", value(payload, "endTime", ""),
                "subjectCode", value(payload, "subjectCode", ""),
                "classId", firstNonEmpty(sessionValue("classId"), sessionValue("groupId")),
                "topType", value(payload, "topType", "0"),
                "pageIndex", value(payload, "pageIndex", "1"),
                "pageSize", value(payload, "pageSize", "20"),
                "userId", requireSession("studentId"),
                "unitId", requireSession("unitId"),
                "userType", "1"), null));
    }

    private JSONObject studyCircleCaseDetail(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/typicalCase/student/getCaseDetail", "POST", params(
                "uuid", required(payload, "uuid"),
                "userId", requireSession("studentId"),
                "caseType", value(payload, "caseType", "1"),
                "userType", "1",
                "unitId", requireSession("unitId")), null));
    }

    private JSONObject studyCircleCasePraise(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/typicalCase/student/modifyPraise", "POST", params(
                "typicalCaseUuid", required(payload, "uuid"),
                "unitId", requireSession("unitId"),
                "userId", requireSession("studentId"),
                "isPraise", value(payload, "isPraise", "1")), null));
    }

    private JSONObject studyCircleProjectDetail(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/teacher/project/studentGetProjectInfo", "POST", params(
                "studentId", requireSession("studentId"),
                "projectUuId", required(payload, "projectUuId"),
                "unitId", requireSession("unitId")), null));
    }

    private JSONObject studyCircleProjectChat(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/teacher/discussionGroup/getChitchatList", "POST", params(
                "userId", requireSession("studentId"),
                "groupUuId", required(payload, "groupUuId"),
                "projectUuId", required(payload, "projectUuId"),
                "unitId", requireSession("unitId"),
                "pageIndex", value(payload, "pageIndex", "1"),
                "submitTime", value(payload, "submitTime", ""),
                "pageSize", "30"), null));
    }

    private JSONObject studyCircleProjectSend(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/teacher/discussionGroup/studentSendInformation", "POST", params(
                "studentId", requireSession("studentId"),
                "groupId", required(payload, "groupUuId"),
                "projectUuId", required(payload, "projectUuId"),
                "resourceType", "0",
                "content", required(payload, "content"),
                "sendTime", value(payload, "sendTime", String.valueOf(System.currentTimeMillis())),
                "longTime", "0",
                "uuid", value(payload, "uuid", java.util.UUID.randomUUID().toString())), null));
    }

    private JSONObject studyCircleProjectSummary(JSONObject payload) throws Exception {
        String groupUuId = value(payload, "groupUuId", "").trim();
        Map<String, String> form = params(
                "projectUuId", required(payload, "projectUuId"),
                "unitId", requireSession("unitId"));
        String path = "/ws/teacher/project/getProjectSummarizeInfo";
        if (!groupUuId.isEmpty()) {
            form.put("groupUuId", groupUuId);
            path = "/ws/teacher/project/getProjectGroupSummarizeInfo";
        }
        return wrap(request(STUDY_CENTER_URL + path, "POST", form, null));
    }

    private JSONObject studyCircleProjectState(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/teacher/project/getSpeechState", "POST", params(
                "projectUuId", required(payload, "projectUuId"),
                "groupUuId", required(payload, "groupUuId"),
                "studentId", requireSession("studentId"),
                "unitId", requireSession("unitId")), null));
    }

    private JSONObject studyCircleProjectResultSave(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/teacher/project/studentSaveSummarize", "POST", params(
                "summarizeUuId", value(payload, "summarizeUuId", ""),
                "projectUuId", required(payload, "projectUuId"),
                "groupUuId", required(payload, "groupUuId"),
                "content", value(payload, "content", "").trim(),
                "studentId", requireSession("studentId"),
                "resourceJsonStr", value(payload, "resources", "[]"),
                "submitType", value(payload, "submitType", "1")), null));
    }

    private JSONObject studyCircleDetail(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/submitQuestion/getSubmitQuestionInfo", "POST", params(
                "submitQuestionUuId", required(payload, "submitQuestionUuId"),
                "unitId", requireSession("unitId")), null));
    }

    private JSONObject studyCircleChat(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/chattingRecords/getChattingRecords", "POST", params(
                "submitQuestionUuId", required(payload, "submitQuestionUuId"),
                "unitId", requireSession("unitId"),
                "userId", requireSession("studentId")), null));
    }

    private JSONObject studyCircleAddQuestion(JSONObject payload) throws Exception {
        String teacherId = required(payload, "teacherId");
        String subjectCode = required(payload, "subjectCode");
        String classId = firstNonEmpty(value(payload, "classId", ""), sessionValue("classId"), sessionValue("groupId"));
        if (classId.isEmpty()) throw new IllegalStateException("提问缺少班级 ID，请重新登录");
        String content = value(payload, "content", "").trim();
        if (content.isEmpty()) content = "老师，求解答";
        return wrap(request(STUDY_CENTER_URL + "/ws/submitQuestion/addSubmitQuestion", "POST", params(
                "studentId", requireSession("studentId"),
                "content", content,
                "picUrls", value(payload, "picUrls", "[]"),
                "aduioList", value(payload, "audioList", "[]"),
                "unitId", requireSession("unitId"),
                "homeworkName", value(payload, "homeworkName", ""),
                "orderNum", value(payload, "orderNum", "0"),
                "teacherId", teacherId,
                "subjectCode", subjectCode,
                "questionId", value(payload, "questionId", ""),
                "classId", classId), null));
    }

    private JSONObject studyCircleAddReply(JSONObject payload) throws Exception {
        String content = value(payload, "content", "").trim();
        String picUrls = value(payload, "picUrls", "[]");
        String audioList = value(payload, "audioList", "[]");
        if (content.isEmpty() && "[]".equals(picUrls) && "[]".equals(audioList)) {
            throw new IllegalArgumentException("请输入回复内容或添加附件");
        }
        return wrap(request(STUDY_CENTER_URL + "/ws/chattingRecords/addChattingRecord", "POST", params(
                "userId", requireSession("studentId"),
                "ownerType", "1",
                "content", content,
                "picUrls", picUrls,
                "aduioList", audioList,
                "submitQuestionUuIds", required(payload, "submitQuestionUuId"),
                "unitId", requireSession("unitId"),
                "showAnalysis", value(payload, "showAnalysis", "0")), null));
    }

    private JSONObject studyCirclePraise(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/submitQuestion/praise", "POST", params(
                "userId", requireSession("studentId"),
                "ownerType", "1",
                "unitId", requireSession("unitId"),
                "submitQuestionUuId", required(payload, "submitQuestionUuId"),
                "praiseType", value(payload, "praiseType", "1")), null));
    }

    private JSONObject studyCircleSetPublic(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/submitQuestion/isPublicSubmitQuestion", "POST", params(
                "submitQuestionUuIds", studyCircleQuestionIds(payload),
                "unitId", requireSession("unitId"), "type", value(payload, "isPublic", "0")), null));
    }

    private JSONObject studyCircleEnd(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/submitQuestion/endSubmitQuestion", "POST", params(
                "submitQuestionUuIds", studyCircleQuestionIds(payload),
                "unitId", requireSession("unitId")), null));
    }

    private JSONObject studyCircleDelete(JSONObject payload) throws Exception {
        return wrap(request(STUDY_CENTER_URL + "/ws/submitQuestion/delSubmitQuestion", "POST", params(
                "submitQuestionUuIds", studyCircleQuestionIds(payload),
                "unitId", requireSession("unitId"), "type", "2"), null));
    }

    private String studyCircleQuestionIds(JSONObject payload) throws Exception {
        return new JSONArray().put(required(payload, "submitQuestionUuId")).toString();
    }

    private String scoreGroupId(JSONObject payload) {
        String groupId = firstNonEmpty(
                payload.optString("groupId", ""),
                sessionValue("classId"),
                sessionValue("groupId"));
        if (groupId.isEmpty()) {
            throw new IllegalStateException("成绩接口缺少 groupId，请重新登录");
        }
        return groupId;
    }

    private JSONObject homeworkStatus(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/common/homework/homeworkStatus", params(
                "homeworkId", required(payload, "homeworkId"),
                "modifyNum", value(payload, "modifyNum", "0"),
                "userId", value(payload, "userId", requireSession("studentId")),
                "unitId", value(payload, "unitId", requireSession("unitId")))));
    }

    private JSONObject homeworkCardInfo(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/teacher/homeworkCard/getHomeworkCardInfo", params(
                "homeworkId", required(payload, "homeworkId"),
                "studentId", value(payload, "studentId", requireSession("studentId")),
                "modifyNum", value(payload, "modifyNum", "0"),
                "unitId", value(payload, "unitId", requireSession("unitId")))));
    }

    private JSONObject correctAnswers(JSONObject payload) throws Exception {
        if (!preferences.getBoolean("debugMode", false)) {
            return failure(403, "仅调试模式可用");
        }
        Map<String, String> query = params(
                "homeworkId", required(payload, "homeworkId"),
                "studentId", "",
                "modifyNum", value(payload, "modifyNum", "0"),
                "unitId", value(payload, "unitId", requireSession("unitId")));
        return wrap(request(
                BASE_URL + "/ws/teacher/homeworkCard/getHomeworkCardInfo?" + encodeForm(query),
                "GET",
                null,
                null));
    }

    private JSONObject cardPreviewUrl(JSONObject payload) throws Exception {
        Map<String, String> signed = params(
                "studentId", requireSession("studentId"),
                "homeworkId", required(payload, "homeworkId"),
                "isShowAnswer", value(payload, "isShowAnswer", "1"),
                "unitId", requireSession("unitId"),
                "endHomeworkModel", value(payload, "endHomeworkModel", "1"),
                "modifyNum", value(payload, "modifyNum", "0"));
        // Explicit JSON null selects the original app's correction entry (no flag).
        if (payload.has("endHomeworkModel") && payload.isNull("endHomeworkModel")) {
            signed.remove("endHomeworkModel");
        }
        String salt = String.valueOf(System.currentTimeMillis());
        String sign = requestSign();
        Map<String, String> query = new LinkedHashMap<>(signed);
        query.put("salt", salt);
        query.put("sign", sign);
        query.put("key", buildKey(signed, salt, sign));
        String url = "https://www.msyk.cn/webview/newQuestion/studentHomeworkCardPreview?" + encodeForm(query);
        return ok(new JSONObject().put("url", url));
    }

    private JSONObject saveCardAnswer(JSONObject payload) throws Exception {
        long now = System.currentTimeMillis();
        String startTime = value(payload, "startTime", "");
        String endTime = value(payload, "endTime", String.valueOf(now));
        if (endTime.isEmpty()) endTime = String.valueOf(now);
        String usedTime = value(payload, "time", "");
        if (usedTime.isEmpty()) {
            try {
                usedTime = !startTime.isEmpty()
                        ? String.valueOf(Math.max(0, (Long.parseLong(endTime) - Long.parseLong(startTime)) / 1000))
                        : "0";
            } catch (NumberFormatException ignored) {
                usedTime = "0";
            }
        }
        return wrap(postSigned("/ws/teacher/homeworkCard/saveCardAnswer", params(
                "answerInfo", value(payload, "answerInfo", "[]"),
                "studentId", value(payload, "studentId", requireSession("studentId")),
                "homeworkId", required(payload, "homeworkId"),
                "type", value(payload, "type", "0"),
                "startTime", startTime,
                "endTime", endTime,
                "time", usedTime,
                "modifyNum", value(payload, "modifyNum", "0"),
                "unitId", value(payload, "unitId", requireSession("unitId")))));
    }

    private JSONObject saveCardAnswerObjectives(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/teacher/homeworkCard/saveCardAnswerObjectives", params(
                "serialNumbers", value(payload, "serialNumbers", ""),
                "answers", value(payload, "answers", ""),
                "studentId", value(payload, "studentId", requireSession("studentId")),
                "homeworkId", required(payload, "homeworkId"),
                "unitId", value(payload, "unitId", requireSession("unitId")),
                "modifyNum", value(payload, "modifyNum", "0"))));
    }

    private JSONObject removeCardAnswer(JSONObject payload) throws Exception {
        String answerId = required(payload, "answerId");
        if ("-1".equals(answerId) || "-10001".equals(answerId)) {
            throw new IllegalArgumentException("删除作业媒体缺少有效 answerId");
        }
        ApiResponse response = postSigned("/ws/teacher/homeworkCard/studentRemoveAnswer", params(
                "answerId", answerId,
                "unitId", value(payload, "unitId", requireSession("unitId"))));
        JSONObject result = wrap(response);
        if (result.optInt("code") != 200) return result;
        Object data = result.opt("data");
        if (data instanceof JSONObject) {
            String businessCode = ((JSONObject) data).optString("code", "");
            if (!businessCode.isEmpty() && !"10000".equals(businessCode)) {
                return failure(500, ((JSONObject) data).optString("message", "删除失败"));
            }
        }
        return result;
    }

    private JSONObject submitReadTime(JSONObject payload) throws Exception {
        return wrap(postSigned("/ws/student/homework/studentHomework/readHomeworksubmitTime", params(
                "homeworkId", required(payload, "homeworkId"),
                "resourceId", required(payload, "resourceId"),
                "studentId", value(payload, "studentId", requireSession("studentId")),
                "quesNum", value(payload, "quesNum", ""),
                "usedTime", value(payload, "usedTime", String.valueOf(System.currentTimeMillis())),
                "unitId", value(payload, "unitId", requireSession("unitId")))));
    }

    private JSONObject submitReadCountTime(JSONObject payload) throws Exception {
        String now = String.valueOf(System.currentTimeMillis());
        return wrap(postSigned("/ws/common/homework/homeworkStatus/readHomeworkModify", params(
                "homeworkId", required(payload, "homeworkId"),
                "userId", value(payload, "userId", requireSession("studentId")),
                "groupId", value(payload, "groupId", ""),
                "startTime", value(payload, "startTime", now),
                "endTime", value(payload, "endTime", now),
                "time", value(payload, "time", now),
                "unitId", value(payload, "unitId", requireSession("unitId")))));
    }

    private JSONObject uploadHomeworkMedia(JSONObject payload) throws Exception {
        int mediaType = Integer.parseInt(value(payload, "mediaType", "0"));
        if (mediaType != 0 && mediaType != 1) throw new IllegalArgumentException("目前仅支持图片或音频答案");
        String questionId = required(payload, "questionId");
        String extension = normalizeExtension(value(payload, "ext", ""), mediaType);
        String answerUuid = value(payload, "uuid", UUID.randomUUID().toString());
        String bitId = value(payload, "bitId", String.valueOf(System.currentTimeMillis()).substring(6));
        String objectKey = "squirrel/android/worldwide/" + System.currentTimeMillis() + "0/"
                + UUID.randomUUID() + "." + extension;
        String contentType = value(payload, "contentType", mediaType == 0 ? "image/jpeg" : "audio/mpeg");

        String encoded = required(payload, "base64");
        int comma = encoded.indexOf(',');
        if (encoded.startsWith("data:") && comma >= 0) encoded = encoded.substring(comma + 1);
        byte[] content = Base64.decode(encoded, Base64.DEFAULT);
        if (content.length == 0) throw new IllegalArgumentException("上传文件为空");

        String salt = String.valueOf(System.currentTimeMillis());
        Map<String, String> credentialForm = params(
                "retry", "0",
                "salt", salt,
                "key", md5Hex("0" + salt + SECRET_KEY));
        JSONObject credentials = requireBusiness(
                request(BASE_URL + "/ws/common/uploadController/getParams", "POST", credentialForm, null),
                "获取OSS凭证");
        for (String field : new String[]{"AccessKeyId", "AccessKeySecret", "SecurityToken"}) {
            if (credentials.optString(field, "").isEmpty()) throw new IllegalStateException("获取OSS凭证缺少 " + field);
        }

        putOss(
                objectKey,
                content,
                contentType,
                credentials.getString("AccessKeyId"),
                credentials.getString("AccessKeySecret"),
                credentials.getString("SecurityToken"));

        String publicUrl = OSS_PUBLIC_BASE + objectKey;
        ApiResponse saved = postSigned("/ws/teacher/homeworkCard/saveSubjectivesCardAnswer", params(
                "questionId", questionId,
                "quesNum", value(payload, "quesNum", ""),
                "picturUrl", publicUrl,
                "uuid", answerUuid,
                "studentId", value(payload, "studentId", requireSession("studentId")),
                "homeworkId", required(payload, "homeworkId"),
                "unitId", value(payload, "unitId", requireSession("unitId")),
                "modifyNum", value(payload, "modifyNum", "0"),
                "pictureStatus", String.valueOf(mediaType)));
        JSONObject savedData = requireBusiness(saved, "登记作业媒体答案");
        JSONObject registration = findRegistration(savedData);
        String studentAnswerId = firstNonEmpty(
                registration.optString("studentAnswerId", ""),
                registration.optString("answerId", ""));
        if (studentAnswerId.isEmpty()) throw new IllegalStateException("登记作业媒体答案成功但缺少 studentAnswerId");

        JSONObject result = new JSONObject()
                .put("url", publicUrl)
                .put("key", objectKey)
                .put("uuid", firstNonEmpty(registration.optString("uuid", ""), answerUuid))
                .put("questionId", firstNonEmpty(registration.optString("questionId", ""), questionId))
                .put("studentAnswerId", studentAnswerId)
                .put("answerType", mediaType)
                .put("bitId", bitId)
                .put("quesNum", value(payload, "quesNum", registration.optString("quesNum", "")))
                .put("durationTime", value(payload, "durationTime", ""));
        return ok(result);
    }

    private JSONObject uploadStudyCircleMedia(JSONObject payload) throws Exception {
        int mediaType = Integer.parseInt(value(payload, "mediaType", "0"));
        if (mediaType != 0 && mediaType != 1) {
            throw new IllegalArgumentException("学习圈仅支持图片或音频附件");
        }
        String extension = normalizeStudyCircleExtension(value(payload, "ext", ""), mediaType);
        String objectKey = "squirrel/android/worldwide/" + System.currentTimeMillis() + "0/"
                + UUID.randomUUID() + "." + extension;
        String contentType = value(payload, "contentType", mediaType == 0 ? "image/jpeg" : "audio/mpeg");
        String encoded = required(payload, "base64");
        int comma = encoded.indexOf(',');
        if (encoded.startsWith("data:") && comma >= 0) encoded = encoded.substring(comma + 1);
        byte[] content = Base64.decode(encoded, Base64.DEFAULT);
        if (content.length == 0) throw new IllegalArgumentException("上传文件为空");

        String salt = String.valueOf(System.currentTimeMillis());
        JSONObject credentials = requireBusiness(
                request(BASE_URL + "/ws/common/uploadController/getParams", "POST", params(
                        "retry", "0",
                        "salt", salt,
                        "key", md5Hex("0" + salt + SECRET_KEY)), null),
                "获取OSS凭证");
        for (String field : new String[]{"AccessKeyId", "AccessKeySecret", "SecurityToken"}) {
            if (credentials.optString(field, "").isEmpty()) {
                throw new IllegalStateException("获取OSS凭证缺少 " + field);
            }
        }
        putOss(objectKey, content, contentType,
                credentials.getString("AccessKeyId"),
                credentials.getString("AccessKeySecret"),
                credentials.getString("SecurityToken"));
        return ok(new JSONObject()
                .put("url", OSS_PUBLIC_BASE + objectKey)
                .put("key", objectKey)
                .put("mediaType", mediaType));
    }

    private JSONObject startHomeworkMediaUpload(JSONObject payload) throws Exception {
        clearExpiredUploads();
        String uploadId = required(payload, "uploadId");
        int expectedLength = payload.optInt("expectedLength", 0);
        if (expectedLength <= 0 || expectedLength > MAX_UPLOAD_BASE64_LENGTH) {
            throw new IllegalArgumentException("上传文件大小无效");
        }

        JSONObject metadata = new JSONObject(payload.toString());
        metadata.remove("uploadId");
        metadata.remove("expectedLength");
        pendingUploads.put(uploadId, new PendingUpload(metadata, expectedLength));
        return ok(new JSONObject().put("uploadId", uploadId));
    }

    private JSONObject appendHomeworkMediaChunk(JSONObject payload) throws Exception {
        String uploadId = required(payload, "uploadId");
        PendingUpload upload = pendingUploads.get(uploadId);
        if (upload == null) throw new IllegalStateException("上传任务不存在或已过期");

        String chunk = required(payload, "chunk");
        if (upload.buffer.length() + chunk.length() > upload.expectedLength) {
            pendingUploads.remove(uploadId);
            throw new IllegalArgumentException("上传分块长度超出预期");
        }
        upload.buffer.append(chunk);
        return ok(new JSONObject()
                .put("received", upload.buffer.length())
                .put("expected", upload.expectedLength));
    }

    private JSONObject finishHomeworkMediaUpload(JSONObject payload) throws Exception {
        String uploadId = required(payload, "uploadId");
        PendingUpload upload = pendingUploads.remove(uploadId);
        if (upload == null) throw new IllegalStateException("上传任务不存在或已过期");
        if (upload.buffer.length() != upload.expectedLength) {
            throw new IllegalStateException("上传文件接收不完整");
        }

        upload.metadata.put("base64", upload.buffer.toString());
        if ("studyCircle".equals(upload.metadata.optString("uploadTarget"))) {
            upload.metadata.remove("uploadTarget");
            return uploadStudyCircleMedia(upload.metadata);
        }
        if ("ossToolkit".equals(upload.metadata.optString("uploadTarget"))) {
            upload.metadata.remove("uploadTarget");
            return replaceOssToolkitImage(upload.metadata);
        }
        return uploadHomeworkMedia(upload.metadata);
    }

    private void clearExpiredUploads() {
        long cutoff = System.currentTimeMillis() - PENDING_UPLOAD_TTL_MS;
        pendingUploads.entrySet().removeIf(entry -> entry.getValue().createdAt < cutoff);
    }

    private void putOss(
            String objectKey,
            byte[] content,
            String contentType,
            String accessKeyId,
            String accessKeySecret,
            String securityToken) throws Exception {
        String contentMd5 = Base64.encodeToString(MessageDigest.getInstance("MD5").digest(content), Base64.NO_WRAP);
        SimpleDateFormat formatter = new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss 'GMT'", Locale.US);
        formatter.setTimeZone(TimeZone.getTimeZone("GMT"));
        String date = formatter.format(new Date());
        String resource = "/" + OSS_BUCKET + "/" + objectKey;
        String stringToSign = "PUT\n" + contentMd5 + "\n" + contentType + "\n" + date
                + "\nx-oss-security-token:" + securityToken + "\n" + resource;

        Mac hmac = Mac.getInstance("HmacSHA1");
        hmac.init(new SecretKeySpec(accessKeySecret.getBytes(StandardCharsets.UTF_8), "HmacSHA1"));
        String signature = Base64.encodeToString(
                hmac.doFinal(stringToSign.getBytes(StandardCharsets.UTF_8)),
                Base64.NO_WRAP);

        HttpURLConnection connection = (HttpURLConnection) new URL(
                "https://" + OSS_BUCKET + "." + OSS_ENDPOINT + "/" + encodePath(objectKey)).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        connection.setRequestMethod("PUT");
        connection.setDoOutput(true);
        connection.setFixedLengthStreamingMode(content.length);
        connection.setRequestProperty("Content-Type", contentType);
        connection.setRequestProperty("Content-MD5", contentMd5);
        connection.setRequestProperty("Date", date);
        connection.setRequestProperty("Authorization", "OSS " + accessKeyId + ":" + signature);
        connection.setRequestProperty("x-oss-security-token", securityToken);
        try (OutputStream output = connection.getOutputStream()) {
            output.write(content);
        }
        int status = connection.getResponseCode();
        String raw = readResponse(connection, status);
        connection.disconnect();
        if (status < 200 || status >= 300) {
            throw new IllegalStateException("OSS上传失败 HTTP " + status + ": " + raw.replaceAll("\\s+", " "));
        }
    }

    private JSONObject ossToolkitLoad(JSONObject payload) throws Exception {
        requireDebugMode();
        String homeworkId = required(payload, "homeworkId").trim();
        if (!homeworkId.matches("\\d+")) throw new IllegalArgumentException("作业 ID 必须是数字");
        return ok(loadOssToolkitData(homeworkId, payload.optBoolean("includeDirectories", true)));
    }

    private JSONObject loadOssToolkitData(String homeworkId, boolean includeDirectories) throws Exception {
        JSONObject homework = requireBusiness(postSigned(
                "/ws/common/homework/homeworkStatus",
                params(
                        "homeworkId", homeworkId,
                        "modifyNum", "0",
                        "userId", requireSession("studentId"),
                        "unitId", requireSession("unitId"))),
                "获取作业");
        JSONObject card = new JSONObject();
        try {
            card = requireBusiness(postSigned(
                    "/ws/teacher/homeworkCard/getHomeworkCardInfo",
                    params(
                            "homeworkId", homeworkId,
                            "studentId", requireSession("studentId"),
                            "modifyNum", "0",
                            "unitId", requireSession("unitId"))),
                    "获取答题卡");
        } catch (Exception ignored) {
        }

        List<JSONObject> homeworkSources = objectSources(homework);
        List<JSONObject> cardSources = objectSources(card);
        List<JSONObject> resources = collectArrays(homeworkSources, "resourceList");
        Map<String, QuestionMeta> questionMap = questionMap(resources);
        LinkedHashMap<String, JSONObject> items = new LinkedHashMap<>();
        List<String> materialUrls = new ArrayList<>();

        for (JSONObject entry : collectArrays(homeworkSources, "studentHomeworkAnswers")) {
            addOssToolkitItem(items, "学生答案", questionLabel("学生答案", entry, questionMap),
                    firstJsonValue(entry, "pictureUrl", "url", "resourceUrl", "picUrl",
                            "audioUrl", "voiceUrl", "videoUrl", "fileUrl"));
        }
        for (JSONObject entry : collectArrays(homeworkSources, "studentAnswerList")) {
            String bitId = firstNonEmpty(
                    jsonString(entry, "bitmapId"),
                    jsonString(entry, "bitId"),
                    "-1");
            addOssToolkitItem(items, "学生答案",
                    questionLabel("学生文件", entry, questionMap) + " · bit=" + bitId,
                    firstJsonValue(entry, "pictureUrl", "url", "resourceUrl", "picUrl",
                            "audioUrl", "voiceUrl", "videoUrl", "fileUrl"));
        }
        for (JSONObject entry : collectArrays(
                homeworkSources, "studentAudioList", "studentVoiceList",
                "studentVideoList", "studentFileList")) {
            addOssToolkitItem(items, "学生答案",
                    questionLabel("学生文件", entry, questionMap),
                    firstJsonValue(entry, "url", "resourceUrl", "audioUrl",
                            "voiceUrl", "videoUrl", "fileUrl"));
        }
        for (JSONObject resource : resources) {
            for (String uploadKey : new String[]{
                    "upLoadPicList", "upLoadAudioList", "upLoadVoiceList",
                    "upLoadVideoList", "upLoadFileList"}) {
                JSONArray uploaded = resource.optJSONArray(uploadKey);
                if (uploaded == null) continue;
                for (int index = 0; index < uploaded.length(); index++) {
                    JSONObject entry = uploaded.optJSONObject(index);
                    if (entry == null) continue;
                    addOssToolkitItem(items, "学生答案",
                            "学生上传 · 题" + value(resource, "orderNum", "?"),
                            firstJsonValue(entry, "url", "pictureUrl", "resourceUrl", "picUrl",
                                    "audioUrl", "voiceUrl", "videoUrl", "fileUrl"));
                }
            }
        }
        for (JSONObject entry : collectArrays(cardSources, "homeworkCardList")) {
            addOssToolkitItem(items, "学生答案",
                    "答题卡文件 · 题" + firstNonEmpty(
                            jsonString(entry, "orderNum"),
                            jsonString(entry, "serialNumber"),
                            "?"),
                    firstJsonValue(entry, "pictureUrl", "url", "audioUrl",
                            "voiceUrl", "videoUrl", "fileUrl"));
        }

        if (!containsCategory(items, "学生答案")) {
            for (JSONObject resource : resources) {
                String resourceId = firstNonEmpty(
                        jsonString(resource, "resId"),
                        jsonString(resource, "resourceId"));
                if (resourceId.isEmpty()) continue;
                try {
                    JSONObject answer = requireBusiness(postSigned(
                            "/ws/student/homework/studentHomework/getHomeworkAnswer",
                            params(
                                    "homeworkId", homeworkId,
                                    "resourceId", resourceId,
                                    "studentId", requireSession("studentId"),
                                    "unitId", requireSession("unitId"),
                                    "modifyNum", value(homework, "modifyNum", "0"))),
                            "读取逐题答案");
                    List<JSONObject> answerSources = objectSources(answer);
                    List<JSONObject> candidates = collectArrays(
                            answerSources, "studentHomeworkAnswers", "studentAnswerList", "answerList");
                    if (candidates.isEmpty()) candidates = answerSources;
                    for (JSONObject entry : candidates) {
                        String raw = firstJsonValue(
                                entry, "pictureUrl", "url", "resourceUrl", "picUrl",
                                "audioUrl", "voiceUrl", "videoUrl", "fileUrl");
                        if (raw.isEmpty()) {
                            String answerReference = jsonString(entry, "answer");
                            if (looksLikeOssFileReference(answerReference)) raw = answerReference;
                        }
                        for (String part : raw.split(",")) {
                            addOssToolkitItem(items, "学生答案",
                                    "逐题答案 · 题" + value(resource, "orderNum", "?"), part);
                        }
                    }
                } catch (Exception ignored) {
                }
            }
        }

        for (JSONObject entry : collectArrays(cardSources, "materialRelas")) {
            String raw = firstJsonValue(entry, "resourceUrl", "sourceFileUrl", "fileUrl", "url");
            materialUrls.add(raw);
            addOssToolkitItem(items, "作业材料",
                    "材料 · " + value(entry, "title", "未命名"), raw);
        }
        for (JSONObject entry : collectArrays(cardSources, "analysistList")) {
            String raw = firstJsonValue(entry, "resourceUrl", "sourceFileUrl", "fileUrl", "url");
            materialUrls.add(raw);
            addOssToolkitItem(items, "作业答案",
                    "答案/解析 · " + value(entry, "title", "未命名"), raw);
        }
        for (JSONObject resource : resources) {
            String raw = firstJsonValue(resource, "resourceUrl", "url", "pictureUrl",
                    "sourceFileUrl", "fileUrl", "audioUrl", "videoUrl");
            materialUrls.add(raw);
            addOssToolkitItem(items, "作业材料",
                    "题目资源 · 题" + value(resource, "orderNum", "?") + " · "
                            + firstNonEmpty(
                                    jsonString(resource, "resTitle"),
                                    jsonString(resource, "title"),
                                    "未命名"),
                    raw);
        }

        if (includeDirectories) {
            Set<String> prefixes = materialDirectoryPrefixes(materialUrls);
            if (!prefixes.isEmpty()) {
                try {
                    JSONObject credentials = fetchOssToolkitCredentials(false);
                    for (String prefix : prefixes) {
                        for (String key : listOssDirectory(prefix, credentials)) {
                            addOssToolkitItem(items, "目录文件",
                                    "目录文件 · " + key.substring(key.lastIndexOf('/') + 1),
                                    OSS_PUBLIC_BASE + key);
                        }
                    }
                } catch (Exception ignored) {
                }
            }
        }

        String homeworkName = "";
        List<JSONObject> allSources = new ArrayList<>(homeworkSources);
        allSources.addAll(cardSources);
        for (JSONObject source : allSources) {
            homeworkName = firstNonEmpty(
                    jsonString(source, "homeworkName"),
                    jsonString(source, "title"));
            if (!homeworkName.isEmpty()) break;
        }
        if (homeworkName.isEmpty()) homeworkName = "作业 " + homeworkId;

        JSONArray itemArray = new JSONArray();
        for (JSONObject item : items.values()) itemArray.put(item);
        return new JSONObject()
                .put("homeworkName", homeworkName)
                .put("items", itemArray);
    }

    private JSONObject replaceOssToolkitImage(JSONObject payload) throws Exception {
        requireDebugMode();
        String homeworkId = required(payload, "homeworkId").trim();
        if (!homeworkId.matches("\\d+")) throw new IllegalArgumentException("作业 ID 必须是数字");
        String objectKey = safeOssObjectKey(required(payload, "ossKey"));

        JSONObject current = loadOssToolkitData(homeworkId, true);
        JSONObject target = null;
        JSONArray items = current.getJSONArray("items");
        for (int index = 0; index < items.length(); index++) {
            JSONObject candidate = items.getJSONObject(index);
            if (objectKey.equals(candidate.optString("ossKey"))) {
                target = candidate;
                break;
            }
        }
        if (target == null) throw new IllegalStateException("目标文件已不在当前作业中，请刷新后重试");

        String encoded = required(payload, "base64");
        int comma = encoded.indexOf(',');
        if (encoded.startsWith("data:") && comma >= 0) encoded = encoded.substring(comma + 1);
        byte[] content = Base64.decode(encoded, Base64.DEFAULT);
        if (content.length == 0) throw new IllegalArgumentException("替换文件为空");
        if (content.length > MAX_TOOLKIT_FILE_BYTES) throw new IllegalArgumentException("替换文件不能超过 50 MB");
        String fileExtension = extensionOf(value(payload, "fileName", ""));
        if (!isSupportedFileExtension(fileExtension)) {
            throw new IllegalArgumentException("不支持该文件格式");
        }
        String targetExtension = extensionOf(objectKey);
        if (!compatibleToolkitFileTypes(targetExtension, fileExtension)) {
            throw new IllegalArgumentException(
                    "替换文件格式不匹配：目标为 ." + targetExtension + "，所选文件为 ." + fileExtension);
        }
        String contentType = detectToolkitContentType(
                content, fileExtension, value(payload, "contentType", ""));

        JSONObject credentials = fetchOssToolkitCredentials(
                "学生答案".equals(target.optString("category")));
        OssResponse deleted = signedOssRequest("DELETE", objectKey, "", credentials, null, "");
        if (deleted.status != 200 && deleted.status != 204) {
            throw new IllegalStateException("删除原文件失败 HTTP " + deleted.status);
        }
        OssResponse uploaded = signedOssRequest(
                "PUT", objectKey, "", credentials, content, contentType);
        if (uploaded.status != 200) {
            throw new IllegalStateException(
                    "原对象已删除，但上传失败 HTTP " + uploaded.status + ": "
                            + new String(uploaded.body, StandardCharsets.UTF_8).replaceAll("\\s+", " "));
        }
        OssResponse verified = signedOssRequest("GET", objectKey, "", credentials, null, "");
        if (verified.status != 200) {
            throw new IllegalStateException("上传后源站读取失败 HTTP " + verified.status);
        }
        String expectedDigest = sha256Hex(content);
        if (!expectedDigest.equals(sha256Hex(verified.body))) {
            throw new IllegalStateException("上传后校验不一致，源站内容不是所选文件");
        }

        JSONObject publicStatus = null;
        try {
            publicStatus = checkOssToolkitData(objectKey, expectedDigest);
        } catch (Exception ignored) {
        }
        JSONObject result = new JSONObject()
                .put("item", target)
                .put("size", verified.body.length)
                .put("digest", expectedDigest);
        if (publicStatus != null) result.put("publicStatus", publicStatus);
        return ok(result);
    }

    private JSONObject checkOssToolkitImage(JSONObject payload) throws Exception {
        requireDebugMode();
        return ok(checkOssToolkitData(
                safeOssObjectKey(required(payload, "ossKey")),
                required(payload, "expectedDigest").toLowerCase(Locale.ROOT)));
    }

    private JSONObject downloadOssToolkitImage(JSONObject payload) throws Exception {
        requireDebugMode();
        String objectKey = safeOssObjectKey(required(payload, "ossKey"));
        String fileName = objectKey.substring(objectKey.lastIndexOf('/') + 1);
        DownloadManager manager = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) throw new IllegalStateException("系统下载服务不可用");
        DownloadManager.Request request = new DownloadManager.Request(
                Uri.parse(OSS_PUBLIC_BASE + encodePath(objectKey) + "?oss_toolkit=" + System.currentTimeMillis()))
                .setTitle(fileName.isEmpty() ? "OSS 文件" : fileName)
                .setDescription("OSS_ToolKit 文件")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        long downloadId = manager.enqueue(request);
        return ok(new JSONObject().put("downloadId", downloadId));
    }

    private JSONObject checkOssToolkitData(String objectKey, String expectedDigest) throws Exception {
        if (!expectedDigest.matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("缺少有效的 SHA256 校验值");
        }
        HttpURLConnection connection = (HttpURLConnection) new URL(
                OSS_PUBLIC_BASE + encodePath(objectKey) + "?oss_toolkit=" + System.currentTimeMillis()).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        connection.setRequestMethod("GET");
        connection.setRequestProperty("Cache-Control", "no-cache");
        int status = connection.getResponseCode();
        byte[] body = readResponseBytes(connection, status);
        String ageValue = connection.getHeaderField("Age");
        String cacheTimeValue = connection.getHeaderField("X-Swift-CacheTime");
        String cacheResult = firstNonEmpty(connection.getHeaderField("X-Cache"), "");
        connection.disconnect();
        if (status != 200) throw new IllegalStateException("公开文件读取失败 HTTP " + status);
        Integer age = parseInteger(ageValue);
        Integer cacheTime = parseInteger(cacheTimeValue);
        JSONObject result = new JSONObject()
                .put("matches", expectedDigest.equals(sha256Hex(body)))
                .put("size", body.length)
                .put("digest", sha256Hex(body))
                .put("cacheResult", cacheResult);
        if (age != null) result.put("age", age);
        if (cacheTime != null) result.put("cacheTime", cacheTime);
        if (age != null && cacheTime != null) {
            result.put("remainingSeconds", Math.max(cacheTime - age, 0));
        }
        return result;
    }

    private JSONObject fetchOssToolkitCredentials(boolean studentMode) throws Exception {
        Map<String, String> form;
        if (studentMode) {
            String salt = String.valueOf(System.currentTimeMillis());
            form = params("salt", salt, "key", md5Hex(salt + SECRET_KEY));
        } else {
            form = params("retry", "0");
        }
        JSONObject credentials = requireBusiness(
                request(BASE_URL + "/ws/common/uploadController/getParams", "POST", form, null),
                "获取 OSS 凭证");
        for (String field : new String[]{"AccessKeyId", "AccessKeySecret", "SecurityToken"}) {
            if (credentials.optString(field).isEmpty()) {
                throw new IllegalStateException("获取 OSS 凭证缺少 " + field);
            }
        }
        return credentials;
    }

    private List<String> listOssDirectory(String prefix, JSONObject credentials) throws Exception {
        OssResponse response = signedOssRequest(
                "GET", "", "prefix=" + URLEncoder.encode(prefix, StandardCharsets.UTF_8.name())
                        + "&max-keys=1000",
                credentials, null, "");
        List<String> result = new ArrayList<>();
        if (response.status != 200) return result;

        XmlPullParser parser = XmlPullParserFactory.newInstance().newPullParser();
        parser.setInput(new StringReader(new String(response.body, StandardCharsets.UTF_8)));
        boolean inContents = false;
        int event = parser.getEventType();
        while (event != XmlPullParser.END_DOCUMENT) {
            if (event == XmlPullParser.START_TAG) {
                if ("Contents".equals(parser.getName())) {
                    inContents = true;
                } else if (inContents && "Key".equals(parser.getName())) {
                    String key = parser.nextText();
                    if (!key.endsWith("/") && isSupportedOssFile(key)) result.add(key);
                }
            } else if (event == XmlPullParser.END_TAG && "Contents".equals(parser.getName())) {
                inContents = false;
            }
            event = parser.next();
        }
        return result;
    }

    private OssResponse signedOssRequest(
            String method,
            String objectKey,
            String query,
            JSONObject credentials,
            byte[] content,
            String contentType) throws Exception {
        String key = objectKey == null ? "" : objectKey;
        String date = httpDate();
        String contentMd5 = content == null ? "" : Base64.encodeToString(
                MessageDigest.getInstance("MD5").digest(content), Base64.NO_WRAP);
        String resource = "/" + OSS_BUCKET + "/" + key;
        String stringToSign = method + "\n" + contentMd5 + "\n" + contentType + "\n" + date
                + "\nx-oss-security-token:" + credentials.getString("SecurityToken")
                + "\n" + resource;
        Mac hmac = Mac.getInstance("HmacSHA1");
        hmac.init(new SecretKeySpec(
                credentials.getString("AccessKeySecret").getBytes(StandardCharsets.UTF_8),
                "HmacSHA1"));
        String signature = Base64.encodeToString(
                hmac.doFinal(stringToSign.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);

        String url = "https://" + OSS_BUCKET + "." + OSS_ENDPOINT + "/" + encodePath(key);
        if (query != null && !query.isEmpty()) url += "?" + query;
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        connection.setRequestMethod(method);
        connection.setRequestProperty("Date", date);
        connection.setRequestProperty(
                "Authorization", "OSS " + credentials.getString("AccessKeyId") + ":" + signature);
        connection.setRequestProperty("x-oss-security-token", credentials.getString("SecurityToken"));
        if (!contentMd5.isEmpty()) connection.setRequestProperty("Content-MD5", contentMd5);
        if (!contentType.isEmpty()) connection.setRequestProperty("Content-Type", contentType);
        if ("PUT".equals(method)) {
            connection.setRequestProperty("Cache-Control", "no-cache, no-store, must-revalidate");
            connection.setRequestProperty("Expires", "Thu, 01 Jan 1970 00:00:00 GMT");
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(content.length);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(content);
            }
        }
        int status = connection.getResponseCode();
        byte[] body = readResponseBytes(connection, status);
        connection.disconnect();
        return new OssResponse(status, body);
    }

    private void requireDebugMode() {
        if (!preferences.getBoolean("debugMode", false)) {
            throw new IllegalStateException("仅调试模式可用");
        }
    }

    private static List<JSONObject> objectSources(JSONObject value) {
        List<JSONObject> result = new ArrayList<>();
        List<JSONObject> queue = new ArrayList<>();
        Set<JSONObject> seen = new HashSet<>();
        queue.add(value);
        for (int index = 0; index < queue.size(); index++) {
            JSONObject current = queue.get(index);
            if (current == null || seen.contains(current)) continue;
            seen.add(current);
            result.add(current);
            for (String key : new String[]{"data", "result", "object", "InfoMap", "infoMap"}) {
                JSONObject nested = current.optJSONObject(key);
                if (nested != null) queue.add(nested);
            }
        }
        return result;
    }

    private static List<JSONObject> collectArrays(List<JSONObject> sources, String... keys) {
        List<JSONObject> result = new ArrayList<>();
        for (JSONObject source : sources) {
            for (String key : keys) {
                JSONArray array = source.optJSONArray(key);
                if (array == null) continue;
                for (int index = 0; index < array.length(); index++) {
                    JSONObject item = array.optJSONObject(index);
                    if (item != null) result.add(item);
                }
            }
        }
        return result;
    }

    private static Map<String, QuestionMeta> questionMap(List<JSONObject> resources) {
        Map<String, QuestionMeta> result = new LinkedHashMap<>();
        for (JSONObject resource : resources) {
            String id = firstNonEmpty(
                    jsonString(resource, "resId"),
                    jsonString(resource, "resourceId"));
            if (!id.isEmpty()) {
                result.put(id, new QuestionMeta(
                        value(resource, "orderNum", "?"),
                        resource.optInt("questionType", 0)));
            }
        }
        return result;
    }

    private static String questionLabel(
            String prefix, JSONObject item, Map<String, QuestionMeta> questionMap) {
        String id = firstNonEmpty(
                jsonString(item, "questionId"),
                jsonString(item, "resId"),
                jsonString(item, "resourceId"));
        QuestionMeta meta = questionMap.get(id);
        String order = meta == null ? value(item, "orderNum", "?") : meta.order;
        int type = meta == null ? item.optInt("questionType", 0) : meta.type;
        String typeName;
        switch (type) {
            case 1: typeName = "单选"; break;
            case 2: typeName = "多选"; break;
            case 3: typeName = "主观"; break;
            case 4: typeName = "填空"; break;
            case 5: typeName = "判断"; break;
            case 6: typeName = "改错"; break;
            default: typeName = "";
        }
        return prefix + " · 题" + order + (typeName.isEmpty() ? "" : " · " + typeName);
    }

    private static void addOssToolkitItem(
            LinkedHashMap<String, JSONObject> target,
            String category,
            String label,
            String rawUrl) throws Exception {
        String url = normalizeOssUrl(rawUrl);
        if (url.isEmpty() || !isSupportedOssFile(url)) return;
        String key = objectKeyFromUrl(url);
        if (key.isEmpty() || target.containsKey(key)) return;
        String extension = extensionOf(key);
        String family = toolkitFileFamily(extension);
        String previewType = "csv".equals(extension)
                ? "text"
                : (family.matches("image|pdf|audio|video|text") ? family : "file");
        String fileName = key.substring(key.lastIndexOf('/') + 1);
        target.put(key, new JSONObject()
                .put("category", category)
                .put("label", label)
                .put("url", url)
                .put("ossKey", key)
                .put("extension", extension)
                .put("family", family)
                .put("previewType", previewType)
                .put("fileName", fileName.isEmpty() ? "未命名文件" : fileName)
                .put("contentType", toolkitContentType(extension)));
    }

    private static boolean containsCategory(
            LinkedHashMap<String, JSONObject> items, String category) {
        for (JSONObject item : items.values()) {
            if (category.equals(item.optString("category"))) return true;
        }
        return false;
    }

    private static Set<String> materialDirectoryPrefixes(List<String> rawUrls) {
        Set<String> result = new HashSet<>();
        for (String raw : rawUrls) {
            String key = objectKeyFromUrl(normalizeOssUrl(raw));
            int slash = key.lastIndexOf('/');
            if (slash < 0) continue;
            String directory = key.substring(0, slash + 1);
            result.add(directory);
            int cut = directory.indexOf("/cut/");
            if (cut >= 0) {
                result.add(directory.substring(0, cut + 1));
            } else if ("pdf".equals(extensionOf(key))) {
                result.add(directory + "cut/");
            }
        }
        return result;
    }

    private static String normalizeOssUrl(String rawValue) {
        String raw = rawValue == null ? "" : rawValue.trim();
        if (raw.isEmpty() || raw.matches("(?i)--|-|null|none|undefined|无")) return "";
        if (raw.startsWith("https://")) return raw;
        if (raw.startsWith("http://")) return "https://" + raw.substring(7);
        if (raw.startsWith("//")) return "https:" + raw;
        return OSS_PUBLIC_BASE + raw.replaceFirst("^/+", "");
    }

    private static String objectKeyFromUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return "";
        try {
            Uri uri = Uri.parse(rawUrl);
            String path = uri.getPath();
            return path == null ? "" : path.replaceFirst("^/+", "");
        } catch (Exception ignored) {
            int query = rawUrl.indexOf('?');
            return (query >= 0 ? rawUrl.substring(0, query) : rawUrl).replaceFirst("^/+", "");
        }
    }

    private static String safeOssObjectKey(String raw) {
        String key = raw == null ? "" : raw.replaceFirst("^/+", "");
        if (key.isEmpty() || key.contains("..") || key.contains("\\") || key.startsWith(".")) {
            throw new IllegalArgumentException("OSS 对象路径无效");
        }
        return key;
    }

    private static String firstJsonValue(JSONObject source, String... keys) {
        for (String key : keys) {
            String value = jsonString(source, key);
            if (!value.trim().isEmpty()) return value;
        }
        return "";
    }

    private static String jsonString(JSONObject source, String key) {
        if (source == null || !source.has(key) || source.isNull(key)) return "";
        Object value = source.opt(key);
        return value == null ? "" : String.valueOf(value);
    }

    private static String extensionOf(String value) {
        String clean = value == null ? "" : value;
        int query = clean.indexOf('?');
        if (query >= 0) clean = clean.substring(0, query);
        int dot = clean.lastIndexOf('.');
        return dot < 0 ? "" : clean.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private static boolean isSupportedOssFile(String value) {
        String extension = extensionOf(value);
        return extension.isEmpty() || isSupportedFileExtension(extension);
    }

    private static boolean looksLikeOssFileReference(String value) {
        String raw = value == null ? "" : value.trim();
        return raw.matches("(?i)^https?://.*")
                || raw.startsWith("//")
                || raw.startsWith("/")
                || raw.contains("/")
                || isSupportedFileExtension(extensionOf(raw));
    }

    private static boolean isImageExtension(String value) {
        return value != null && value.matches("(?i)jpg|jpeg|png|gif|bmp|webp|tif|tiff");
    }

    private static boolean isSupportedFileExtension(String value) {
        return value != null && value.matches(
                "(?i)jpg|jpeg|png|gif|bmp|webp|tif|tiff|pdf|doc|docx|rtf|xls|xlsx|csv|"
                        + "ppt|pptx|mp3|m4a|aac|wav|ogg|flac|mp4|m4v|mov|webm|mkv|"
                        + "txt|md|json|xml|html|htm|zip|rar|7z");
    }

    private static String toolkitFileFamily(String extension) {
        if (isImageExtension(extension)) return "image";
        if ("pdf".equals(extension)) return "pdf";
        if (extension.matches("doc|docx|rtf")) return "document";
        if (extension.matches("xls|xlsx|csv")) return "spreadsheet";
        if (extension.matches("ppt|pptx")) return "presentation";
        if (extension.matches("mp3|m4a|aac|wav|ogg|flac")) return "audio";
        if (extension.matches("mp4|m4v|mov|webm|mkv")) return "video";
        if (extension.matches("txt|md|json|xml|html|htm")) return "text";
        if (extension.matches("zip|rar|7z")) return "archive";
        return "file";
    }

    private static boolean compatibleToolkitFileTypes(String targetExtension, String uploadExtension) {
        if (targetExtension == null || targetExtension.isEmpty()) return true;
        if (targetExtension.equals(uploadExtension)) return true;
        if (targetExtension.matches("html|htm") && uploadExtension.matches("html|htm")) return true;
        String targetFamily = toolkitFileFamily(targetExtension);
        return targetFamily.equals(toolkitFileFamily(uploadExtension))
                && targetFamily.matches("image|audio|video");
    }

    private static String toolkitContentType(String extension) {
        switch (extension) {
            case "jpg":
            case "jpeg": return "image/jpeg";
            case "png": return "image/png";
            case "gif": return "image/gif";
            case "bmp": return "image/bmp";
            case "webp": return "image/webp";
            case "tif":
            case "tiff": return "image/tiff";
            case "pdf": return "application/pdf";
            case "doc": return "application/msword";
            case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            case "rtf": return "application/rtf";
            case "xls": return "application/vnd.ms-excel";
            case "xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            case "csv": return "text/csv";
            case "ppt": return "application/vnd.ms-powerpoint";
            case "pptx": return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
            case "mp3": return "audio/mpeg";
            case "m4a": return "audio/mp4";
            case "aac": return "audio/aac";
            case "wav": return "audio/wav";
            case "ogg": return "audio/ogg";
            case "flac": return "audio/flac";
            case "mp4": return "video/mp4";
            case "m4v": return "video/x-m4v";
            case "mov": return "video/quicktime";
            case "webm": return "video/webm";
            case "mkv": return "video/x-matroska";
            case "txt": return "text/plain";
            case "md": return "text/markdown";
            case "json": return "application/json";
            case "xml": return "application/xml";
            case "html":
            case "htm": return "text/html";
            case "zip": return "application/zip";
            case "rar": return "application/vnd.rar";
            case "7z": return "application/x-7z-compressed";
            default: return "application/octet-stream";
        }
    }

    private static String detectToolkitContentType(
            byte[] content, String extension, String declaredContentType) {
        if (isImageExtension(extension)) return detectImageContentType(content);
        if ("pdf".equals(extension)) {
            String header = content.length >= 5
                    ? new String(content, 0, 5, StandardCharsets.US_ASCII) : "";
            if (!"%PDF-".equals(header)) throw new IllegalArgumentException("所选文件不是有效的 PDF");
        }
        String declared = declaredContentType == null ? "" : declaredContentType.trim();
        return declared.isEmpty() || "application/octet-stream".equals(declared)
                ? toolkitContentType(extension) : declared;
    }

    private static String detectImageContentType(byte[] content) {
        if (content.length >= 3
                && (content[0] & 0xff) == 0xff
                && (content[1] & 0xff) == 0xd8
                && (content[2] & 0xff) == 0xff) return "image/jpeg";
        if (content.length >= 8
                && (content[0] & 0xff) == 137
                && content[1] == 80 && content[2] == 78 && content[3] == 71
                && content[4] == 13 && content[5] == 10 && content[6] == 26 && content[7] == 10) {
            return "image/png";
        }
        if (content.length >= 6) {
            String header = new String(content, 0, 6, StandardCharsets.US_ASCII);
            if ("GIF87a".equals(header) || "GIF89a".equals(header)) return "image/gif";
        }
        if (content.length >= 2 && content[0] == 'B' && content[1] == 'M') return "image/bmp";
        if (content.length >= 12
                && "RIFF".equals(new String(content, 0, 4, StandardCharsets.US_ASCII))
                && "WEBP".equals(new String(content, 8, 4, StandardCharsets.US_ASCII))) {
            return "image/webp";
        }
        if (content.length >= 4
                && (((content[0] == 'I' && content[1] == 'I') && content[2] == 42 && content[3] == 0)
                || ((content[0] == 'M' && content[1] == 'M') && content[2] == 0 && content[3] == 42))) {
            return "image/tiff";
        }
        throw new IllegalArgumentException("所选文件不是受支持的图片");
    }

    private static String sha256Hex(byte[] content) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(content);
        StringBuilder result = new StringBuilder(digest.length * 2);
        for (byte value : digest) result.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        return result.toString();
    }

    private static String httpDate() {
        SimpleDateFormat formatter = new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss 'GMT'", Locale.US);
        formatter.setTimeZone(TimeZone.getTimeZone("GMT"));
        return formatter.format(new Date());
    }

    private static byte[] readResponseBytes(HttpURLConnection connection, int status) throws Exception {
        InputStream source = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        if (source == null) return new byte[0];
        if ("gzip".equalsIgnoreCase(connection.getContentEncoding())) source = new GZIPInputStream(source);
        try (InputStream input = source; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) >= 0) output.write(buffer, 0, read);
            return output.toByteArray();
        }
    }

    private static Integer parseInteger(String value) {
        try {
            return value == null ? null : Integer.valueOf(value);
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private ApiResponse postSigned(String path, Map<String, String> values) throws Exception {
        String sign = requestSign();
        String salt = String.valueOf(System.currentTimeMillis());
        Map<String, String> form = new LinkedHashMap<>(values);
        form.put("salt", salt);
        form.put("sign", sign);
        form.put("key", buildKey(values, salt, sign));
        return request(BASE_URL + path, "POST", form, null);
    }

    private String requestSign() {
        if (alwaysEmptySign) return "";

        String sign = sessionValue("sessionSign");
        // 安徽平板登录沿用原版空 sign 请求，密码登录仍必须具备服务端签名。
        if (sign.isEmpty() && !"id".equals(sessionValue("loginMode"))) {
            throw new IllegalStateException("会话缺少 sessionSign，请重新登录");
        }
        return sign;
    }

    private ApiResponse request(
            String url,
            String method,
            Map<String, String> form,
            Map<String, String> headers) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        connection.setRequestMethod(method);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", USER_AGENT);
        connection.setRequestProperty("Accept-Encoding", "gzip");
        if (headers != null) {
            for (Map.Entry<String, String> entry : headers.entrySet()) {
                connection.setRequestProperty(entry.getKey(), entry.getValue());
            }
        }
        if (form != null && !"GET".equals(method)) {
            byte[] body = encodeForm(form).getBytes(StandardCharsets.UTF_8);
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(body.length);
            connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            try (OutputStream output = connection.getOutputStream()) {
                output.write(body);
            }
        }
        int status = connection.getResponseCode();
        String raw = readResponse(connection, status);
        connection.disconnect();
        return new ApiResponse(status, raw, parseJson(raw));
    }

    private static String readResponse(HttpURLConnection connection, int status) throws Exception {
        InputStream source = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        if (source == null) return "";
        if ("gzip".equalsIgnoreCase(connection.getContentEncoding())) source = new GZIPInputStream(source);
        try (InputStream input = source; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) >= 0) output.write(buffer, 0, read);
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }

    private JSONObject wrap(ApiResponse response) throws Exception {
        if (response.status != 200) return failure(500, "HTTP " + response.status);
        return new JSONObject()
                .put("code", 200)
                .put("data", response.data == null ? JSONObject.NULL : response.data)
                .put("raw", response.raw);
    }

    private static JSONObject ok(Object data) throws Exception {
        JSONObject result = new JSONObject().put("code", 200);
        if (data != null) result.put("data", data);
        return result;
    }

    private static JSONObject failure(int code, String message) throws Exception {
        return new JSONObject().put("code", code).put("msg", message == null ? "请求失败" : message);
    }

    private static JSONObject requireBusiness(ApiResponse response, String action) throws Exception {
        if (response.status != 200) throw new IllegalStateException(action + " HTTP " + response.status);
        if (!(response.data instanceof JSONObject)) throw new IllegalStateException(action + "响应异常");
        JSONObject data = (JSONObject) response.data;
        String code = data.optString("code", "");
        if (!code.isEmpty() && !"10000".equals(code)) {
            throw new IllegalStateException(firstNonEmpty(
                    data.optString("message", ""),
                    data.optString("msg", ""),
                    action + " code=" + code));
        }
        return data;
    }

    private String requireSession(String key) {
        String result = sessionValue(key);
        if (result.isEmpty()) throw new IllegalStateException("缺少登录会话字段: " + key);
        return result;
    }

    private String sessionValue(String key) {
        return session.optString(key, "");
    }

    private static String required(JSONObject payload, String key) {
        String result = value(payload, key, "");
        if (result.isEmpty()) throw new IllegalArgumentException("缺少参数: " + key);
        return result;
    }

    private static String value(JSONObject payload, String key, String fallback) {
        if (payload != null && payload.has(key) && !payload.isNull(key)) {
            Object raw = payload.opt(key);
            return raw == null ? fallback : String.valueOf(raw);
        }
        return fallback == null ? "" : fallback;
    }

    private static Map<String, String> params(Object... entries) {
        Map<String, String> result = new LinkedHashMap<>();
        for (int index = 0; index + 1 < entries.length; index += 2) {
            Object value = entries[index + 1];
            result.put(String.valueOf(entries[index]), value == null ? "" : String.valueOf(value));
        }
        return result;
    }

    private static String buildKey(Map<String, String> values, String salt, String sign) throws Exception {
        StringBuilder source = new StringBuilder();
        for (String value : new TreeMap<>(values).values()) source.append(value == null ? "" : value);
        source.append(salt).append(sign).append(SECRET_KEY);
        return md5Hex(source.toString());
    }

    private static String md5Hex(String source) throws Exception {
        byte[] digest = MessageDigest.getInstance("MD5").digest(source.getBytes(StandardCharsets.UTF_8));
        StringBuilder result = new StringBuilder(digest.length * 2);
        for (byte value : digest) result.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        return result.toString();
    }

    private static String decodeServerSign(String encoded) throws Exception {
        byte[] keyBytes = Base64.decode(PUBLIC_KEY64, Base64.DEFAULT);
        PublicKey publicKey = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(keyBytes));
        Cipher cipher = Cipher.getInstance("RSA/ECB/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, publicKey);
        byte[] block = cipher.doFinal(Base64.decode(encoded.replaceAll("\\s+", ""), Base64.DEFAULT));
        if (block.length < 11 || block[0] != 0 || (block[1] != 1 && block[1] != 2)) {
            throw new IllegalStateException("serverSign RSA 数据无效");
        }
        int separator = 2;
        while (separator < block.length && block[separator] != 0) separator++;
        if (separator >= block.length) throw new IllegalStateException("serverSign padding 无效");
        String plaintext = new String(block, separator + 1, block.length - separator - 1, StandardCharsets.UTF_8);
        String[] parts = plaintext.split(":");
        if (parts.length < 2) throw new IllegalStateException("serverSign 内容无效");
        return parts[1] + parts[0];
    }

    private static SessionSignResult resolveServerSessionSign(
            JSONObject data,
            JSONObject nested,
            JSONObject info,
            String serverSign,
            String studentId,
            boolean trustServer) throws Exception {
        try {
            if (serverSign == null || serverSign.isEmpty()) {
                throw new IllegalStateException("登录响应缺少 serverSign");
            }
            return new SessionSignResult(decodeServerSign(serverSign), false, "");
        } catch (Exception error) {
            if (!trustServer) throw error;

            String directSessionSign = firstNonEmpty(
                    info.optString("sessionSign", ""),
                    data.optString("sessionSign", ""),
                    nested == null ? "" : nested.optString("sessionSign", ""));
            String token = firstNonEmpty(
                    info.optString("token", ""), info.optString("authToken", ""),
                    data.optString("token", ""), data.optString("authToken", ""),
                    nested == null ? "" : nested.optString("token", ""),
                    nested == null ? "" : nested.optString("authToken", ""));
            String fallbackSign = firstNonEmpty(
                    directSessionSign,
                    !token.isEmpty() && !studentId.isEmpty() ? token + studentId : "",
                    serverSign);
            if (fallbackSign.isEmpty()) {
                throw new IllegalStateException(
                        "RSA 校验失败，且服务器未返回可用的会话数据：" + error.getMessage());
            }
            return new SessionSignResult(
                    fallbackSign,
                    true,
                    "服务器 RSA 数据校验失败，已按“始终信任服务器”设置继续登录。当前会话安全性无法确认，部分功能可能不可用。");
        }
    }

    private static String encodeForm(Map<String, String> values) throws Exception {
        StringBuilder result = new StringBuilder();
        for (Map.Entry<String, String> entry : values.entrySet()) {
            if (result.length() > 0) result.append('&');
            result.append(URLEncoder.encode(entry.getKey(), StandardCharsets.UTF_8.name()));
            result.append('=');
            result.append(URLEncoder.encode(entry.getValue() == null ? "" : entry.getValue(), StandardCharsets.UTF_8.name()));
        }
        return result.toString();
    }

    private static String encodePath(String path) throws Exception {
        String[] parts = path.split("/");
        StringBuilder result = new StringBuilder();
        for (int index = 0; index < parts.length; index++) {
            if (index > 0) result.append('/');
            result.append(URLEncoder.encode(parts[index], StandardCharsets.UTF_8.name()).replace("+", "%20"));
        }
        return result.toString();
    }

    private static Object parseJson(String raw) {
        if (raw == null) return null;
        String value = raw.trim();
        try {
            if (value.startsWith("{")) return new JSONObject(value);
            if (value.startsWith("[")) return new JSONArray(value);
        } catch (Exception ignored) {
        }
        return raw;
    }

    private static JSONObject parseObject(String raw) {
        try {
            return raw == null || raw.isEmpty() ? null : new JSONObject(raw);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String firstNonEmpty(String... values) {
        for (String value : values) if (value != null && !value.isEmpty()) return value;
        return "";
    }

    private static String normalizeExtension(String extension, int mediaType) {
        String value = extension == null ? "" : extension.toLowerCase(Locale.ROOT).replaceFirst("^\\.", "");
        if (mediaType == 0) return "jpg";
        if (value.matches("mp3|m4a|aac|wav|ogg|webm")) return value;
        return "mp3";
    }

    private static String normalizeStudyCircleExtension(String extension, int mediaType) {
        String value = extension == null ? "" : extension.toLowerCase(Locale.ROOT).replaceFirst("^\\.", "");
        if (mediaType == 0 && value.matches("jpg|jpeg|png|gif|webp|bmp")) return value;
        if (mediaType == 0) return "jpg";
        return normalizeExtension(value, mediaType);
    }

    private static JSONObject findRegistration(JSONObject data) {
        for (String key : new String[]{"data", "result", "object", "InfoMap"}) {
            Object candidate = data.opt(key);
            if (candidate instanceof JSONObject && hasRegistrationField((JSONObject) candidate)) {
                return (JSONObject) candidate;
            }
        }
        return data;
    }

    private static boolean hasRegistrationField(JSONObject value) {
        return value.has("studentAnswerId") || value.has("answerId")
                || value.has("uuid") || value.has("questionId");
    }

    private static final class ApiResponse {
        final int status;
        final String raw;
        final Object data;

        ApiResponse(int status, String raw, Object data) {
            this.status = status;
            this.raw = raw;
            this.data = data;
        }
    }

    private static final class OssResponse {
        final int status;
        final byte[] body;

        OssResponse(int status, byte[] body) {
            this.status = status;
            this.body = body;
        }
    }

    private static final class QuestionMeta {
        final String order;
        final int type;

        QuestionMeta(String order, int type) {
            this.order = order;
            this.type = type;
        }
    }

    private static final class SessionSignResult {
        final String sessionSign;
        final boolean bypassed;
        final String warning;

        SessionSignResult(String sessionSign, boolean bypassed, String warning) {
            this.sessionSign = sessionSign;
            this.bypassed = bypassed;
            this.warning = warning;
        }
    }

    private static final class PendingUpload {
        final JSONObject metadata;
        final int expectedLength;
        final long createdAt = System.currentTimeMillis();
        final StringBuilder buffer;

        PendingUpload(JSONObject metadata, int expectedLength) {
            this.metadata = metadata;
            this.expectedLength = expectedLength;
            this.buffer = new StringBuilder(expectedLength);
        }
    }
}
