import * as fs from "fs-extra";
import * as path from "path";
import * as os from "os";
import { Config, ParseLanguageList, ParseTrustProxy } from "./Config";

describe("Config", () => {
  describe("constructor defaults", () => {
    const originalEnv = process.env;

    beforeEach(() => {
      // Clear relevant env vars to test defaults
      delete process.env.DATA_DIR;
      delete process.env.TMP_DIR;
      delete process.env.DEV_MODE;
    });

    afterAll(() => {
      process.env = originalEnv;
    });

    it("should set default values", () => {
      const config = new Config();
      expect(config.DATA_DIR).toBe("/data");
      expect(config.TMP_DIR).toBe("/tmp");
      expect(config.DEV_MODE).toBe(false);
      expect(config.APPLICATION_TITLE).toBe("Planner");
      expect(config.API_PORT).toBe(8080);
      expect(config.CORS_POLICY_ORIGIN).toBe("");
      expect(config.JWT_KEY).toBe("");
      expect(config.DATABASE_TYPE).toBe("sqlite");
      // Literal effective values (30 days sliding, 90 days absolute cap) from
      // the session policy doc.
      expect(config.JWT_VALIDITY_DURATION).toBe(2592000);
      expect(config.JWT_SESSION_MAX_DURATION).toBe(7776000);
      expect(config.TRUST_PROXY).toBe("loopback,linklocal,uniquelocal");
      expect(config.ATTACHMENT_MAX_SIZE).toBe(10);
      expect(config.LLM_API_KEY).toBe("");
      expect(config.LLM_API_URL).toBe(
        "https://api.deepseek.com/chat/completions",
      );
      expect(config.LLM_MODEL).toBe("deepseek-chat");
      expect(config.LLM_RECOMMENDATION_ENABLED).toBe(false);
      expect(config.LLM_RECOMMENDATION_SCHEDULE_CRON).toBe("0 0 * * *");
      expect(config.RATE_LIMIT_LLM_IMPROVE_MAX).toBe(30);
      expect(config.RATE_LIMIT_LLM_REGENERATE_MAX).toBe(5);
      expect(config.DICTATION_ENABLED).toBe(false);
      expect(config.STT_MODE).toBe("external");
      expect(config.STT_API_URL).toBe("");
      expect(config.STT_API_KEY).toBe("");
      expect(config.STT_MODEL).toBe("whisper-large-v3-turbo");
      expect(config.STT_API_TIMEOUT_MS).toBe(120000);
      expect(config.STT_EMBEDDED_MODEL).toBe("ggml-base");
      expect(config.STT_EMBEDDED_BIN_PATH).toBe("");
      expect(config.STT_EMBEDDED_THREADS).toBe(0);
      expect(config.STT_EMBEDDED_TRIM_SILENCE).toBe(true);
      expect(config.DICTATION_LANGUAGE).toBe("auto");
      expect(config.DICTATION_LANGUAGES).toEqual([
        "en",
        "fr",
        "de",
        "es",
        "it",
        "pt",
        "nl",
      ]);
      expect(config.DICTATION_ESTIMATED_RTF).toBe(0);
      expect(config.DICTATION_MAX_DURATION_SECONDS).toBe(120);
      expect(config.DICTATION_MAX_UPLOAD_MB).toBe(10);
      expect(config.DICTATION_IMPORT_MIN_DURATION_SECONDS).toBe(30);
      expect(config.DICTATION_IMPORT_MAX_DURATION_SECONDS).toBe(7200);
      expect(config.RATE_LIMIT_DICTATION_MAX).toBe(30);
      expect(config.RATE_LIMIT_DICTATION_JOB_MAX).toBe(3000);
      expect(config.DICTATION_HOTWORDS_MAX).toBe(50);
      expect(config.DICTATION_VOCABULARY_MAX).toBe(200);
      expect(config.DICTATION_CONFIDENCE_THRESHOLD).toBe(0.6);
      expect(config.LOGIN_CODE_ENABLED).toBe(true);
      expect(config.LOGIN_CODE_TTL_SECONDS).toBe(300);
      expect(config.LOGIN_CODE_ROTATION_SECONDS).toBe(30);
      expect(config.LOGIN_CODE_GRACE_SECONDS).toBe(60);
      expect(config.LOGIN_CODE_POLL_INTERVAL_MS).toBe(2000);
      expect(config.LOGIN_CODE_MAX_ATTEMPTS).toBe(5);
      expect(config.LOGIN_CODE_MAX_PENDING).toBe(100);
      expect(config.LOGIN_CODE_APPROVE_REQUIRE_PASSWORD).toBe(false);
      expect(config.LOGIN_CODE_RATE_LIMIT_CREATE_MAX).toBe(10);
      expect(config.LOGIN_CODE_RATE_LIMIT_POLL_MAX).toBe(120);
      expect(config.LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX).toBe(120);
      expect(config.LOGIN_CODE_RATE_LIMIT_APPROVE_MAX).toBe(10);
      expect(config.LOGIN_CODE_RATE_LIMIT_WINDOW_SECONDS).toBe(60);
    });

    it("should respect environment variables in constructor", () => {
      process.env.DATA_DIR = "/custom/data";
      process.env.TMP_DIR = "/custom/tmp";
      process.env.DEV_MODE = "true";

      const config = new Config();
      expect(config.DATA_DIR).toBe("/custom/data");
      expect(config.TMP_DIR).toBe("/custom/tmp");
      expect(config.DEV_MODE).toBe(true);
    });
  });

  describe("reload", () => {
    let dir: string;
    const originalEnv = process.env;
    const originalConfigFile = process.env.CONFIG_FILE;

    beforeEach(async () => {
      process.env = { ...originalEnv };
      dir = await fs.mkdtemp(path.join(os.tmpdir(), "planner-config-"));
      process.env.CONFIG_FILE = path.join(dir, "config.json");
    });

    afterEach(async () => {
      process.env = originalEnv;
      if (originalConfigFile === undefined) {
        delete process.env.CONFIG_FILE;
      } else {
        process.env.CONFIG_FILE = originalConfigFile;
      }
      await fs.remove(dir);
    });

    async function writeConfig(content: Record<string, unknown>) {
      await fs.writeJson(process.env.CONFIG_FILE, content);
      const config = new Config();
      await config.reload();
      return config;
    }

    it("should refuse to start without a JWT_KEY outside DEV_MODE", async () => {
      delete process.env.DEV_MODE;
      await fs.writeJson(process.env.CONFIG_FILE, { API_PORT: 8080 });
      const config = new Config();
      await expect(config.reload()).rejects.toThrow(/JWT_KEY/);
    });

    it("should refuse the placeholder JWT_KEY 'dev' outside DEV_MODE", async () => {
      delete process.env.DEV_MODE;
      await fs.writeJson(process.env.CONFIG_FILE, { JWT_KEY: "dev" });
      const config = new Config();
      await expect(config.reload()).rejects.toThrow(/JWT_KEY/);
    });

    it("should refuse a whitespace-only JWT_KEY outside DEV_MODE", async () => {
      delete process.env.DEV_MODE;
      await fs.writeJson(process.env.CONFIG_FILE, { JWT_KEY: "   " });
      const config = new Config();
      await expect(config.reload()).rejects.toThrow(/JWT_KEY/);
    });

    it("should accept a real JWT_KEY outside DEV_MODE", async () => {
      delete process.env.DEV_MODE;
      const config = await writeConfig({ JWT_KEY: "a-strong-secret" });
      expect(config.JWT_KEY).toBe("a-strong-secret");
    });

    it("should generate a usable JWT_KEY in DEV_MODE when none is configured", async () => {
      process.env.DEV_MODE = "true";
      const config = new Config();
      await fs.writeJson(process.env.CONFIG_FILE, {});
      await expect(config.reload()).resolves.toBeUndefined();
      expect(config.JWT_KEY).not.toBe("");
      expect(config.JWT_KEY).not.toBe("dev");
      expect(config.JWT_KEY.length).toBeGreaterThanOrEqual(64);
    });

    it("should keep the generated DEV_MODE key stable across reloads", async () => {
      process.env.DEV_MODE = "true";
      const config = await writeConfig({});
      const generated = config.JWT_KEY;
      await config.reload();
      expect(config.JWT_KEY).toBe(generated);

      const other = new Config();
      await other.reload();
      expect(other.JWT_KEY).toBe(generated);
    });

    it("should keep an explicit JWT_KEY in DEV_MODE", async () => {
      process.env.DEV_MODE = "true";
      const config = await writeConfig({ JWT_KEY: "my-dev-key" });
      expect(config.JWT_KEY).toBe("my-dev-key");
    });

    it("should read the rate limits and attachment size from the config file", async () => {
      process.env.DEV_MODE = "true";
      const config = await writeConfig({
        JWT_KEY: "k",
        RATE_LIMIT_LLM_IMPROVE_MAX: 7,
        RATE_LIMIT_LLM_REGENERATE_MAX: 2,
        ATTACHMENT_MAX_SIZE: 25,
        DICTATION_ENABLED: true,
        STT_MODE: "embedded",
        STT_API_URL: "https://stt.local",
        STT_API_KEY: "stt-secret",
        STT_MODEL: "whisper-small",
        STT_EMBEDDED_MODEL: "ggml-small",
        STT_EMBEDDED_BIN_PATH: "/opt/whisper/whisper-cli",
        STT_EMBEDDED_THREADS: 2,
        STT_EMBEDDED_TRIM_SILENCE: false,
        DICTATION_LANGUAGE: "fr",
        DICTATION_LANGUAGES: ["fr", "en"],
        DICTATION_ESTIMATED_RTF: 0.4,
        DICTATION_MAX_DURATION_SECONDS: 60,
        DICTATION_MAX_UPLOAD_MB: 5,
        RATE_LIMIT_DICTATION_MAX: 12,
        DICTATION_HOTWORDS_MAX: 20,
        DICTATION_VOCABULARY_MAX: 100,
        DICTATION_CONFIDENCE_THRESHOLD: 0.75,
      });
      expect(config.RATE_LIMIT_LLM_IMPROVE_MAX).toBe(7);
      expect(config.RATE_LIMIT_LLM_REGENERATE_MAX).toBe(2);
      expect(config.ATTACHMENT_MAX_SIZE).toBe(25);
      expect(config.DICTATION_ENABLED).toBe(true);
      expect(config.STT_MODE).toBe("embedded");
      expect(config.STT_API_URL).toBe("https://stt.local");
      expect(config.STT_API_KEY).toBe("stt-secret");
      expect(config.STT_MODEL).toBe("whisper-small");
      expect(config.STT_EMBEDDED_MODEL).toBe("ggml-small");
      expect(config.STT_EMBEDDED_BIN_PATH).toBe("/opt/whisper/whisper-cli");
      expect(config.STT_EMBEDDED_THREADS).toBe(2);
      expect(config.STT_EMBEDDED_TRIM_SILENCE).toBe(false);
      expect(config.DICTATION_LANGUAGE).toBe("fr");
      expect(config.DICTATION_LANGUAGES).toEqual(["fr", "en"]);
      expect(config.DICTATION_ESTIMATED_RTF).toBe(0.4);
      expect(config.DICTATION_MAX_DURATION_SECONDS).toBe(60);
      expect(config.DICTATION_MAX_UPLOAD_MB).toBe(5);
      expect(config.RATE_LIMIT_DICTATION_MAX).toBe(12);
      expect(config.DICTATION_HOTWORDS_MAX).toBe(20);
      expect(config.DICTATION_VOCABULARY_MAX).toBe(100);
      expect(config.DICTATION_CONFIDENCE_THRESHOLD).toBe(0.75);
    });

    it("should let env variables override the rate limits", async () => {
      process.env.DEV_MODE = "true";
      process.env.RATE_LIMIT_LLM_IMPROVE_MAX = "11";
      process.env.RATE_LIMIT_LLM_REGENERATE_MAX = "3";
      process.env.DICTATION_ENABLED = "true";
      process.env.STT_MODE = "embedded";
      process.env.STT_API_URL = "https://stt-env.local";
      process.env.STT_API_KEY = "stt-env-secret";
      process.env.STT_MODEL = "whisper-env";
      process.env.STT_EMBEDDED_MODEL = "ggml-tiny-env";
      process.env.STT_EMBEDDED_BIN_PATH = "/usr/local/bin/whisper-cli-env";
      process.env.STT_EMBEDDED_THREADS = "3";
      process.env.STT_EMBEDDED_TRIM_SILENCE = "false";
      process.env.DICTATION_LANGUAGE = "de";
      process.env.DICTATION_LANGUAGES = "de, en ,fr";
      process.env.DICTATION_ESTIMATED_RTF = "0.6";
      process.env.DICTATION_MAX_DURATION_SECONDS = "90";
      process.env.DICTATION_MAX_UPLOAD_MB = "7";
      process.env.RATE_LIMIT_DICTATION_MAX = "21";
      process.env.DICTATION_HOTWORDS_MAX = "12";
      process.env.DICTATION_VOCABULARY_MAX = "80";
      process.env.DICTATION_CONFIDENCE_THRESHOLD = "0.8";
      const config = await writeConfig({
        JWT_KEY: "k",
        RATE_LIMIT_LLM_IMPROVE_MAX: 7,
        RATE_LIMIT_LLM_REGENERATE_MAX: 2,
        RATE_LIMIT_DICTATION_MAX: 12,
      });
      expect(config.RATE_LIMIT_LLM_IMPROVE_MAX).toBe(11);
      expect(config.RATE_LIMIT_LLM_REGENERATE_MAX).toBe(3);
      expect(config.DICTATION_ENABLED).toBe(true);
      expect(config.STT_MODE).toBe("embedded");
      expect(config.STT_API_URL).toBe("https://stt-env.local");
      expect(config.STT_API_KEY).toBe("stt-env-secret");
      expect(config.STT_MODEL).toBe("whisper-env");
      expect(config.STT_EMBEDDED_MODEL).toBe("ggml-tiny-env");
      expect(config.STT_EMBEDDED_BIN_PATH).toBe("/usr/local/bin/whisper-cli-env");
      expect(config.STT_EMBEDDED_THREADS).toBe(3);
      expect(config.STT_EMBEDDED_TRIM_SILENCE).toBe(false);
      expect(config.DICTATION_LANGUAGE).toBe("de");
      expect(config.DICTATION_LANGUAGES).toEqual(["de", "en", "fr"]);
      expect(config.DICTATION_ESTIMATED_RTF).toBe(0.6);
      expect(config.DICTATION_MAX_DURATION_SECONDS).toBe(90);
      expect(config.DICTATION_MAX_UPLOAD_MB).toBe(7);
      expect(config.RATE_LIMIT_DICTATION_MAX).toBe(21);
      expect(config.DICTATION_HOTWORDS_MAX).toBe(12);
      expect(config.DICTATION_VOCABULARY_MAX).toBe(80);
      expect(config.DICTATION_CONFIDENCE_THRESHOLD).toBe(0.8);
    });

    it("should clamp the dictation tuning values", async () => {
      process.env.DEV_MODE = "true";
      const low = await writeConfig({
        JWT_KEY: "k",
        DICTATION_HOTWORDS_MAX: 0,
        DICTATION_VOCABULARY_MAX: -5,
        DICTATION_CONFIDENCE_THRESHOLD: 2,
      });
      expect(low.DICTATION_HOTWORDS_MAX).toBe(1);
      expect(low.DICTATION_VOCABULARY_MAX).toBe(1);
      expect(low.DICTATION_CONFIDENCE_THRESHOLD).toBe(0.95);

      const high = await writeConfig({
        JWT_KEY: "k",
        DICTATION_HOTWORDS_MAX: 5000,
        DICTATION_VOCABULARY_MAX: 5000,
        DICTATION_CONFIDENCE_THRESHOLD: 0,
      });
      expect(high.DICTATION_HOTWORDS_MAX).toBe(200);
      expect(high.DICTATION_VOCABULARY_MAX).toBe(1000);
      expect(high.DICTATION_CONFIDENCE_THRESHOLD).toBe(0.05);
    });

    it("should default CORS to no origin (same-origin only)", async () => {
      process.env.DEV_MODE = "true";
      const config = await writeConfig({ JWT_KEY: "k" });
      expect(config.CORS_POLICY_ORIGIN).toBe("");
    });

    it("should read the login-code settings from the config file", async () => {
      process.env.DEV_MODE = "true";
      const defaults = await writeConfig({ JWT_KEY: "k" });
      expect(defaults.LOGIN_CODE_ENABLED).toBe(true);
      expect(defaults.LOGIN_CODE_TTL_SECONDS).toBe(300);
      expect(defaults.LOGIN_CODE_POLL_INTERVAL_MS).toBe(2000);
      expect(defaults.LOGIN_CODE_MAX_PENDING).toBe(100);
      expect(defaults.LOGIN_CODE_APPROVE_REQUIRE_PASSWORD).toBe(false);
      expect(defaults.LOGIN_CODE_RATE_LIMIT_POLL_MAX).toBe(120);

      const config = await writeConfig({
        JWT_KEY: "k",
        LOGIN_CODE_ENABLED: false,
        LOGIN_CODE_TTL_SECONDS: 120,
        LOGIN_CODE_ROTATION_SECONDS: 15,
        LOGIN_CODE_GRACE_SECONDS: 45,
        LOGIN_CODE_POLL_INTERVAL_MS: 1500,
        LOGIN_CODE_MAX_ATTEMPTS: 4,
        LOGIN_CODE_MAX_PENDING: 25,
        LOGIN_CODE_APPROVE_REQUIRE_PASSWORD: true,
        LOGIN_CODE_RATE_LIMIT_CREATE_MAX: 6,
        LOGIN_CODE_RATE_LIMIT_POLL_MAX: 90,
        LOGIN_CODE_RATE_LIMIT_APPROVE_MAX: 8,
        LOGIN_CODE_RATE_LIMIT_WINDOW_SECONDS: 30,
      });
      expect(config.LOGIN_CODE_ENABLED).toBe(false);
      expect(config.LOGIN_CODE_TTL_SECONDS).toBe(120);
      expect(config.LOGIN_CODE_ROTATION_SECONDS).toBe(15);
      expect(config.LOGIN_CODE_GRACE_SECONDS).toBe(45);
      expect(config.LOGIN_CODE_POLL_INTERVAL_MS).toBe(1500);
      expect(config.LOGIN_CODE_MAX_ATTEMPTS).toBe(4);
      expect(config.LOGIN_CODE_MAX_PENDING).toBe(25);
      expect(config.LOGIN_CODE_APPROVE_REQUIRE_PASSWORD).toBe(true);
      expect(config.LOGIN_CODE_RATE_LIMIT_CREATE_MAX).toBe(6);
      expect(config.LOGIN_CODE_RATE_LIMIT_POLL_MAX).toBe(90);
      expect(config.LOGIN_CODE_RATE_LIMIT_APPROVE_MAX).toBe(8);
      expect(config.LOGIN_CODE_RATE_LIMIT_WINDOW_SECONDS).toBe(30);
    });

    it("should let env variables override the login-code settings", async () => {
      process.env.DEV_MODE = "true";
      process.env.LOGIN_CODE_ENABLED = "false";
      process.env.LOGIN_CODE_TTL_SECONDS = "90";
      process.env.LOGIN_CODE_ROTATION_SECONDS = "20";
      process.env.LOGIN_CODE_GRACE_SECONDS = "10";
      process.env.LOGIN_CODE_POLL_INTERVAL_MS = "500";
      process.env.LOGIN_CODE_MAX_ATTEMPTS = "3";
      process.env.LOGIN_CODE_MAX_PENDING = "7";
      process.env.LOGIN_CODE_APPROVE_REQUIRE_PASSWORD = "true";
      process.env.LOGIN_CODE_RATE_LIMIT_CREATE_MAX = "2";
      process.env.LOGIN_CODE_RATE_LIMIT_POLL_MAX = "40";
      process.env.LOGIN_CODE_RATE_LIMIT_APPROVE_MAX = "4";
      process.env.LOGIN_CODE_RATE_LIMIT_WINDOW_SECONDS = "15";
      const config = await writeConfig({
        JWT_KEY: "k",
        LOGIN_CODE_TTL_SECONDS: 300,
        LOGIN_CODE_ENABLED: true,
      });
      expect(config.LOGIN_CODE_ENABLED).toBe(false);
      expect(config.LOGIN_CODE_TTL_SECONDS).toBe(90);
      expect(config.LOGIN_CODE_ROTATION_SECONDS).toBe(20);
      expect(config.LOGIN_CODE_GRACE_SECONDS).toBe(10);
      expect(config.LOGIN_CODE_POLL_INTERVAL_MS).toBe(500);
      expect(config.LOGIN_CODE_MAX_ATTEMPTS).toBe(3);
      expect(config.LOGIN_CODE_MAX_PENDING).toBe(7);
      expect(config.LOGIN_CODE_APPROVE_REQUIRE_PASSWORD).toBe(true);
      expect(config.LOGIN_CODE_RATE_LIMIT_CREATE_MAX).toBe(2);
      expect(config.LOGIN_CODE_RATE_LIMIT_POLL_MAX).toBe(40);
      expect(config.LOGIN_CODE_RATE_LIMIT_APPROVE_MAX).toBe(4);
      expect(config.LOGIN_CODE_RATE_LIMIT_WINDOW_SECONDS).toBe(15);

      // A non-numeric env value keeps the file/default value.
      process.env.LOGIN_CODE_TTL_SECONDS = "not-a-number";
      const fallback = await writeConfig({
        JWT_KEY: "k",
        LOGIN_CODE_TTL_SECONDS: 120,
      });
      expect(fallback.LOGIN_CODE_TTL_SECONDS).toBe(120);
    });

    it("should prefer a JWT_KEY from the environment over the file", async () => {
      process.env.DEV_MODE = "true";
      process.env.JWT_KEY = "env-secret";
      const config = await writeConfig({ JWT_KEY: "file-secret" });
      expect(config.JWT_KEY).toBe("env-secret");
    });

    it("should read the trust proxy, session cap and poll IP limit from the file", async () => {
      process.env.DEV_MODE = "true";
      const config = await writeConfig({
        JWT_KEY: "k",
        TRUST_PROXY: "false",
        JWT_VALIDITY_DURATION: 3600,
        JWT_SESSION_MAX_DURATION: 7200,
        LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX: 42,
      });
      expect(config.TRUST_PROXY).toBe("false");
      expect(config.JWT_SESSION_MAX_DURATION).toBe(7200);
      expect(config.LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX).toBe(42);
    });

    it("should let env variables override the trust proxy, session cap and poll IP limit", async () => {
      process.env.DEV_MODE = "true";
      process.env.TRUST_PROXY = "loopback";
      process.env.JWT_SESSION_MAX_DURATION = "999999";
      process.env.LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX = "7";
      const config = await writeConfig({
        JWT_KEY: "k",
        TRUST_PROXY: "false",
        JWT_VALIDITY_DURATION: 3600,
        JWT_SESSION_MAX_DURATION: 7200,
        LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX: 42,
      });
      expect(config.TRUST_PROXY).toBe("loopback");
      expect(config.JWT_SESSION_MAX_DURATION).toBe(999999);
      expect(config.LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX).toBe(7);

      // An explicitly empty env value disables trustProxy.
      process.env.TRUST_PROXY = "";
      const empty = await writeConfig({ JWT_KEY: "k", TRUST_PROXY: "loopback" });
      expect(empty.TRUST_PROXY).toBe("");
    });

    it("should clamp the session cap to at least the sliding validity", async () => {
      process.env.DEV_MODE = "true";
      const clamped = await writeConfig({
        JWT_KEY: "k",
        JWT_VALIDITY_DURATION: 3600,
        JWT_SESSION_MAX_DURATION: 60,
      });
      expect(clamped.JWT_SESSION_MAX_DURATION).toBe(3600);

      for (const invalid of [0, -5, "not-a-number"]) {
        const fallback = await writeConfig({
          JWT_KEY: "k",
          JWT_SESSION_MAX_DURATION: invalid,
        });
        expect(fallback.JWT_SESSION_MAX_DURATION).toBe(7776000);
      }
    });

    it("should clamp the login-code poll IP limit", async () => {
      process.env.DEV_MODE = "true";
      const low = await writeConfig({
        JWT_KEY: "k",
        LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX: 0,
      });
      expect(low.LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX).toBe(1);
      const high = await writeConfig({
        JWT_KEY: "k",
        LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX: 999999,
      });
      expect(high.LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX).toBe(10000);
    });

    it("should read and clamp the STT API timeout and dictation job poll limit", async () => {
      process.env.DEV_MODE = "true";
      const config = await writeConfig({
        JWT_KEY: "k",
        STT_API_TIMEOUT_MS: 45000,
        RATE_LIMIT_DICTATION_JOB_MAX: 500,
      });
      expect(config.STT_API_TIMEOUT_MS).toBe(45000);
      expect(config.RATE_LIMIT_DICTATION_JOB_MAX).toBe(500);

      const low = await writeConfig({
        JWT_KEY: "k",
        STT_API_TIMEOUT_MS: 50,
        RATE_LIMIT_DICTATION_JOB_MAX: 0,
      });
      expect(low.STT_API_TIMEOUT_MS).toBe(1000);
      expect(low.RATE_LIMIT_DICTATION_JOB_MAX).toBe(1);

      const high = await writeConfig({
        JWT_KEY: "k",
        STT_API_TIMEOUT_MS: 99999999,
        RATE_LIMIT_DICTATION_JOB_MAX: 99999999,
      });
      expect(high.STT_API_TIMEOUT_MS).toBe(900000);
      expect(high.RATE_LIMIT_DICTATION_JOB_MAX).toBe(100000);
    });

    it("should let env variables override the STT API timeout and dictation job poll limit", async () => {
      process.env.DEV_MODE = "true";
      process.env.STT_API_TIMEOUT_MS = "20000";
      process.env.RATE_LIMIT_DICTATION_JOB_MAX = "42";
      try {
        const config = await writeConfig({
          JWT_KEY: "k",
          STT_API_TIMEOUT_MS: 45000,
          RATE_LIMIT_DICTATION_JOB_MAX: 500,
        });
        expect(config.STT_API_TIMEOUT_MS).toBe(20000);
        expect(config.RATE_LIMIT_DICTATION_JOB_MAX).toBe(42);

        process.env.STT_API_TIMEOUT_MS = "1";
        process.env.RATE_LIMIT_DICTATION_JOB_MAX = "0";
        const clamped = await writeConfig({ JWT_KEY: "k" });
        expect(clamped.STT_API_TIMEOUT_MS).toBe(1000);
        expect(clamped.RATE_LIMIT_DICTATION_JOB_MAX).toBe(1);
      } finally {
        delete process.env.STT_API_TIMEOUT_MS;
        delete process.env.RATE_LIMIT_DICTATION_JOB_MAX;
      }
    });

    it("should clamp the import minimum duration between 0 and the max duration", async () => {
      process.env.DEV_MODE = "true";
      const disabled = await writeConfig({
        JWT_KEY: "k",
        DICTATION_IMPORT_MIN_DURATION_SECONDS: 0,
      });
      expect(disabled.DICTATION_IMPORT_MIN_DURATION_SECONDS).toBe(0);

      const negative = await writeConfig({
        JWT_KEY: "k",
        DICTATION_IMPORT_MIN_DURATION_SECONDS: -5,
      });
      expect(negative.DICTATION_IMPORT_MIN_DURATION_SECONDS).toBe(0);

      const capped = await writeConfig({
        JWT_KEY: "k",
        DICTATION_IMPORT_MAX_DURATION_SECONDS: 120,
        DICTATION_IMPORT_MIN_DURATION_SECONDS: 500,
      });
      expect(capped.DICTATION_IMPORT_MIN_DURATION_SECONDS).toBe(120);

      const invalid = await writeConfig({
        JWT_KEY: "k",
        DICTATION_IMPORT_MIN_DURATION_SECONDS: "not-a-number",
      });
      expect(invalid.DICTATION_IMPORT_MIN_DURATION_SECONDS).toBe(30);

      process.env.DICTATION_IMPORT_MIN_DURATION_SECONDS = "0";
      try {
        const viaEnv = await writeConfig({
          JWT_KEY: "k",
          DICTATION_IMPORT_MIN_DURATION_SECONDS: 45,
        });
        expect(viaEnv.DICTATION_IMPORT_MIN_DURATION_SECONDS).toBe(0);
      } finally {
        delete process.env.DICTATION_IMPORT_MIN_DURATION_SECONDS;
      }
    });

    it("should warn when the dictation job poll limit changes on reload", async () => {
      process.env.DEV_MODE = "true";
      const config = await writeConfig({
        JWT_KEY: "k",
        RATE_LIMIT_DICTATION_JOB_MAX: 500,
      });
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      try {
        await fs.writeJson(process.env.CONFIG_FILE, {
          JWT_KEY: "k",
          RATE_LIMIT_DICTATION_JOB_MAX: 900,
        });
        await config.reload();
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining(
            "RATE_LIMIT_DICTATION_JOB_MAX changed but is only applied at startup",
          ),
        );
      } finally {
        warn.mockRestore();
      }
    });

    it("should keep the previous configuration when a reload is invalid", async () => {
      delete process.env.DEV_MODE;
      delete process.env.JWT_KEY;
      const config = await writeConfig({
        JWT_KEY: "good-secret",
        API_PORT: 8081,
      });
      await fs.writeJson(process.env.CONFIG_FILE, {
        JWT_KEY: "",
        API_PORT: 9999,
        APPLICATION_TITLE: "Broken",
      });

      await expect(config.reload()).rejects.toThrow(/JWT_KEY/);

      expect(config.JWT_KEY).toBe("good-secret");
      expect(config.API_PORT).toBe(8081);
      expect(config.APPLICATION_TITLE).toBe("Planner");
    });

    it("should warn when a startup-only setting changes on reload", async () => {
      process.env.DEV_MODE = "true";
      const config = await writeConfig({ JWT_KEY: "k", API_PORT: 8080 });
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      try {
        await fs.writeJson(process.env.CONFIG_FILE, {
          JWT_KEY: "k",
          API_PORT: 9090,
        });
        await config.reload();

        expect(config.API_PORT).toBe(9090);
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining(
            "API_PORT changed but is only applied at startup",
          ),
        );

        warn.mockClear();
        await fs.writeJson(process.env.CONFIG_FILE, {
          JWT_KEY: "k",
          API_PORT: 9090,
          APPLICATION_TITLE: "Renamed",
        });
        await config.reload();
        expect(config.APPLICATION_TITLE).toBe("Renamed");
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe("IsDictationSttConfigured", () => {    it("should require the url, key and model in external mode", () => {
      const config = new Config();
      config.STT_MODE = "external";
      config.STT_API_URL = "";
      config.STT_API_KEY = "";
      config.STT_MODEL = "";

      expect(config.IsDictationSttConfigured()).toBe(false);

      config.STT_API_URL = "https://stt.test";
      expect(config.IsDictationSttConfigured()).toBe(false);
      config.STT_API_KEY = "stt-key";
      expect(config.IsDictationSttConfigured()).toBe(false);
      config.STT_MODEL = "whisper-test";
      expect(config.IsDictationSttConfigured()).toBe(true);
    });

    it("should require the embedded model in embedded mode", () => {
      const config = new Config();
      config.STT_MODE = "embedded";
      config.STT_EMBEDDED_MODEL = "";

      expect(config.IsDictationSttConfigured()).toBe(false);

      config.STT_EMBEDDED_MODEL = "ggml-base";
      expect(config.IsDictationSttConfigured()).toBe(true);
    });

    it("should be configured in external mode once the url and key are set (default model)", () => {
      const config = new Config();
      config.STT_API_URL = "https://stt.test";
      config.STT_API_KEY = "stt-key";
      expect(config.IsDictationSttConfigured()).toBe(true);
    });
  });

  describe("ParseTrustProxy", () => {
    it("should map false-y keywords and empty values to false", () => {
      for (const value of [
        false,
        "",
        "false",
        " FALSE ",
        "off",
        "none",
        "no",
        "0",
        ",",
        undefined,
      ]) {
        expect(ParseTrustProxy(value)).toBe(false);
      }
    });

    it("should map true-y keywords to true", () => {
      expect(ParseTrustProxy(true)).toBe(true);
      for (const value of ["true", "on", "yes", "1", " TRUE "]) {
        expect(ParseTrustProxy(value)).toBe(true);
      }
    });

    it("should parse and normalize proxy lists", () => {
      expect(ParseTrustProxy("loopback, linklocal ,uniquelocal")).toEqual([
        "loopback",
        "linklocal",
        "uniquelocal",
      ]);
      expect(ParseTrustProxy("127.0.0.1,,10.0.0.0/8")).toEqual([
        "127.0.0.1",
        "10.0.0.0/8",
      ]);
      expect(ParseTrustProxy(["loopback", " 10.0.0.0/8 "])).toEqual([
        "loopback",
        "10.0.0.0/8",
      ]);
    });
  });

  describe("ParseLanguageList", () => {
    const fallback = ["en", "fr"];

    it("should normalize, deduplicate and drop invalid entries", () => {
      expect(
        ParseLanguageList([" FR ", "en", "", "auto", "not a code", "fr"], fallback),
      ).toEqual(["fr", "en"]);
      expect(ParseLanguageList("de, ES ,de", fallback)).toEqual(["de", "es"]);
    });

    it("should accept regional language codes", () => {
      expect(ParseLanguageList("pt-BR,zh-Hans", fallback)).toEqual([
        "pt-br",
        "zh-hans",
      ]);
    });

    it("should fall back to the default list when nothing valid remains", () => {
      expect(ParseLanguageList([], fallback)).toEqual(fallback);
      expect(ParseLanguageList("auto", fallback)).toEqual(fallback);
      expect(ParseLanguageList(undefined, fallback)).toEqual(fallback);
      expect(ParseLanguageList(42, fallback)).toEqual(fallback);
    });
  });
});
