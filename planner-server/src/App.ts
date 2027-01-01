import fastifyCors from "@fastify/cors";
import fastifyRateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { watchFile, readJsonSync } from "fs-extra";
import * as path from "path";
import { Config, ParseTrustProxy } from "./Config";
import { DbUtilsClose, DbUtilsInit } from "./utils/DbUtils";
import { formatLocalDate } from "./utils/DateUtils";
import { RunMigrations } from "./DbMigrations";
import { AuthInit, AuthGetUserSession } from "./users/Auth";
import { ApiKeysDataBackfillHashes } from "./users/ApiKeysData";
import { UsersRoutes } from "./users/UsersRoutes";
import { LoginRateLimiterStartSweep } from "./users/LoginRateLimiter";
import { UsersDataList } from "./users/UsersData";
import { LoginCodesRegisterRoutes } from "./users/LoginCodes";
import { ProjectsRoutes } from "./projects/ProjectsRoutes";
import { ProjectsDataAdd, ProjectsDataList } from "./projects/ProjectsData";
import { Project } from "./model/Project";
import { TasksRoutes } from "./tasks/TasksRoutes";
import { NotesRoutes } from "./notes/NotesRoutes";
import { ViewsRoutes } from "./views/ViewsRoutes";
import { StatusesRoutes } from "./statuses/StatusesRoutes";
import { LabelsRoutes } from "./labels/LabelsRoutes";
import { StatusesCatalogSeedIfEmpty } from "./statuses/StatusesData";
import { RecommendationInit } from "./recommendation/Recommendation";
import { RecommendationRoutes } from "./recommendation/RecommendationRoutes";
import { TaskImproveInit } from "./tasks/TaskImprove";
import { DictationInit } from "./dictation/Dictation";
import { DictationLongformInit } from "./dictation/DictationLongform";
import { DictationRoutes } from "./dictation/DictationRoutes";
import { DictationInboxRoutes } from "./dictation/DictationInboxRoutes";
import { DictationImportRoutes } from "./dictation/DictationImportRoutes";
import { DictationVocabularyRoutes } from "./dictation/DictationVocabularyRoutes";
import { DictationPhrasesRoutes } from "./dictation/DictationPhrasesRoutes";
import { DictationTelemetryInit } from "./dictation/DictationTelemetry";
import {
  SttWhisperCppGetStatus,
  SttWhisperCppShutdown,
} from "./dictation/SttWhisperCpp";
import { NotificationsInit } from "./notifications/Notifications";
import { NotificationsRoutes } from "./notifications/NotificationsRoutes";
import { CleanupInit } from "./cleanup/CleanupScheduler";
import { CleanupRoutes } from "./cleanup/CleanupRoutes";
import { TaskTemplatesRoutes } from "./tasktemplates/TaskTemplatesRoutes";
import { TaskTemplatesSchedulerInit } from "./tasktemplates/TaskTemplatesScheduler";
import { TaskTemplatesBackfillFromRecurrence } from "./tasktemplates/TaskTemplatesBackfill";
import {
  StandardLogger,
  StandardMeter,
  StandardTracer,
} from "@devopsplaybook.io/otel-utils";
import { StandardTracerFastifyRegisterHooks } from "@devopsplaybook.io/otel-utils-fastify";
import { FastifyErrorHandlerRegister } from "@devopsplaybook.io/common-utils/fastify-error-handler";
import { SecurityHeadersRegister } from "./utils/SecurityHeaders";
import { ShutdownInstall } from "./Shutdown";

import fastifyCompress from "@fastify/compress";
import fastifyMultipart from "@fastify/multipart";

const logger = console;

logger.info("====== Starting planner Server ======");

const appVersion = (() => {
  try {
    return readJsonSync(path.join(__dirname, "../package.json")).version;
  } catch {
    return "0.0.0";
  }
})();

// The server timezone (the container's TZ) drives every day boundary: the
// task template cron schedules, the dated instance titles, the overdue
// windows and the notifications fallback. Log it so a misconfigured TZ is
// visible at startup.
const resolvedTimezone =
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
logger.info(
  `[Timezone] Server timezone: ${resolvedTimezone} (TZ="${process.env.TZ || ""}"), server date: ${formatLocalDate(new Date())}`,
);

Promise.resolve()
  .then(async () => {
    //
    const config = new Config();
    await config.reload();
    watchFile(config.CONFIG_FILE, () => {
      logger.info(`Config updated: ${config.CONFIG_FILE}`);
      config.reload().catch((error) => {
        logger.error(`Config reload rejected: ${error.message}`);
      });
    });

    // Initialize database and auth
    await DbUtilsInit(config);
    await AuthInit(config);
    await RunMigrations();
    // Convert recurring tasks into task templates (one-time, idempotent),
    // then start the cron scheduler over the resulting templates
    await TaskTemplatesBackfillFromRecurrence();
    // Hash any plaintext API keys left by older versions (idempotent)
    await ApiKeysDataBackfillHashes();
    await StatusesCatalogSeedIfEmpty();
    await RecommendationInit(config);
    await TaskImproveInit(config);
    DictationLongformInit(config);
    await DictationInit(config);
    await NotificationsInit(config);
    CleanupInit();
    LoginRateLimiterStartSweep();
    await TaskTemplatesSchedulerInit();

    // Ensure a default project exists
    const existingProjects = await ProjectsDataList();
    if (existingProjects.length === 0) {
      const defaultProject = new Project();
      defaultProject.name = "General";
      defaultProject.isDefault = true;
      await ProjectsDataAdd(defaultProject);
      logger.info("Created default project: General");
    }

    // APIs

    const fastify = Fastify({
      logger: {
        level: "error",
      },
      trustProxy: ParseTrustProxy(config.TRUST_PROXY),
    });

    // Unexpected failures must not leak driver codes or internal messages to
    // clients (e.g. SQLITE_READONLY on a read-only data volume); the original
    // error stays in the server logs and 4xx responses keep their message
    FastifyErrorHandlerRegister(fastify);

    // Security headers for the SPA (hash-pinned CSP for the generated inline
    // scripts); attachment routes keep their own sandbox CSP
    await SecurityHeadersRegister(fastify, path.join(__dirname, "../web"));

    // OpenTelemetry: exported when OPENTELEMETRY_COLLECTOR_* is configured,
    // inert no-op otherwise
    const otelConfig = {
      SERVICE_ID: "planner-server",
      VERSION: appVersion,
      OPENTELEMETRY_COLLECTOR_HTTP_TRACES:
        process.env.OPENTELEMETRY_COLLECTOR_HTTP_TRACES,
      OPENTELEMETRY_COLLECTOR_HTTP_METRICS:
        process.env.OPENTELEMETRY_COLLECTOR_HTTP_METRICS,
      OPENTELEMETRY_COLLECTOR_HTTP_LOGS:
        process.env.OPENTELEMETRY_COLLECTOR_HTTP_LOGS,
      OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER:
        process.env.OPENTELEMETRY_COLLECT_AUTHORIZATION_HEADER,
    };
    const standardTracer = new StandardTracer(otelConfig);
    const standardMeter = new StandardMeter(otelConfig);
    DictationTelemetryInit(standardTracer, standardMeter);
    const standardLogger = new StandardLogger();
    standardLogger.initOTel(otelConfig);
    StandardTracerFastifyRegisterHooks(fastify, standardTracer, standardLogger, {
      rootApiPath: "/api",
      ignoreListSuffix: ["/api/status"],
    });

    await fastify.register(fastifyCompress, {
      global: true,
      threshold: 1024,
      encodings: ["gzip", "deflate"],
    });

    await fastify.register(fastifyMultipart, {
      limits: {
        fileSize: config.ATTACHMENT_MAX_SIZE * 1024 * 1024,
      },
    });

    // Rate limits are opt-in per route (see the LLM endpoints)
    await fastify.register(fastifyRateLimit, {
      global: false,
    });

    if (config.CORS_POLICY_ORIGIN) {
      await fastify.register(fastifyCors, {
        origin: config.CORS_POLICY_ORIGIN,
        methods: "GET,PUT,POST,DELETE",
      });
    }

    fastify.get("/api/status", async () => {
      return { started: true };
    });

    fastify.get("/api/status/config", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(401).send({ error: "Access Denied" });
      }
      const embeddedEngine = config.STT_MODE === "embedded";
      const engineStatus = embeddedEngine
        ? SttWhisperCppGetStatus(config)
        : { state: "ready" as const };
      const engineState =
        engineStatus.state === "ready"
          ? "ready"
          : engineStatus.state === "error"
            ? "error"
            : "preparing";
      return res.status(200).send({
        llmRecommendationEnabled:
          config.LLM_RECOMMENDATION_ENABLED && !!config.LLM_API_KEY,
        llmImproveEnabled: !!config.LLM_API_KEY,
        dictationEnabled: config.DICTATION_ENABLED,
        dictationSttConfigured: config.IsDictationSttConfigured(),
        dictation: {
          maxDurationSeconds: config.DICTATION_MAX_DURATION_SECONDS,
          maxUploadMb: config.DICTATION_MAX_UPLOAD_MB,
          defaultLanguage: config.DICTATION_LANGUAGE,
          languages: ["auto", ...config.DICTATION_LANGUAGES],
          // Capability flag: this server accepts source=inline on the
          // dictation API.
          inlineJobs: true,
          estimatedRtf:
            config.DICTATION_ESTIMATED_RTF > 0
              ? config.DICTATION_ESTIMATED_RTF
              : embeddedEngine
                ? 0.5
                : 0.1,
          engine: embeddedEngine ? "embedded" : "external",
          engineState,
          model: embeddedEngine
            ? config.STT_EMBEDDED_MODEL
            : config.STT_MODEL,
          hotwordsMax: config.DICTATION_HOTWORDS_MAX,
          vocabularyMax: config.DICTATION_VOCABULARY_MAX,
          confidenceThreshold: config.DICTATION_CONFIDENCE_THRESHOLD,
          // Segment confidence exists only with the embedded JSON output
          confidenceAvailable: embeddedEngine,
          translationLanguages: [...config.DICTATION_LANGUAGES],
          actionSchema: 2,
          applyActions: true,
          ask: true,
          phrasesMax: config.DICTATION_PHRASES_MAX,
          importEnabled:
            config.DICTATION_ENABLED && config.DICTATION_IMPORT_ENABLED,
          importMaxMb: config.DICTATION_IMPORT_MAX_MB,
          importMaxDurationSeconds:
            config.DICTATION_IMPORT_MAX_DURATION_SECONDS,
          importMinDurationSeconds:
            config.DICTATION_IMPORT_MIN_DURATION_SECONDS,
          segmentSeconds: config.DICTATION_IMPORT_SEGMENT_SECONDS,
          inboxTtlHours: config.DICTATION_INBOX_TTL_HOURS,
          meetingTtlDays: config.DICTATION_MEETING_TTL_DAYS,
          keepAudioDefault: false,
          audioKeepMaxMb: config.DICTATION_AUDIO_KEEP_MAX_MB,
          audioRetentionDays: config.DICTATION_AUDIO_RETENTION_DAYS,
          notificationsSupported: config.DICTATION_NOTIFY_READY,
        },
      });
    });

    fastify.get("/api/status/initialization", async (req, res) => {
      if ((await UsersDataList()).length === 0) {
        return res.status(200).send({ initialized: false });
      }
      return res.status(200).send({ initialized: true });
    });

    // Register API routes
    await fastify.register(
      async (instance) => {
        await new UsersRoutes().getRoutes(instance);
      },
      { prefix: "/api/users" },
    );

    // Cross-device "login with a code": the host @fastify/rate-limit
    // ({global:false}) is already registered, so the library uses per-route
    // limits instead of re-registering the plugin.
    await fastify.register(
      async (instance) => {
        await LoginCodesRegisterRoutes(instance, config);
      },
      { prefix: "/api/users/login-codes" },
    );

    await fastify.register(
      async (instance) => {
        await new ProjectsRoutes().getRoutes(instance);
      },
      { prefix: "/api/projects" },
    );

    await fastify.register(
      async (instance) => {
        await new TasksRoutes(
          config.RATE_LIMIT_LLM_IMPROVE_MAX,
          config.DATA_DIR,
        ).getRoutes(instance);
      },
      { prefix: "/api/tasks" },
    );

    await fastify.register(
      async (instance) => {
        await new NotesRoutes(config.DATA_DIR).getRoutes(instance);
      },
      { prefix: "/api/notes" },
    );

    await fastify.register(
      async (instance) => {
        await new ViewsRoutes().getRoutes(instance);
      },
      { prefix: "/api/views" },
    );

    await fastify.register(
      async (instance) => {
        await new StatusesRoutes().getRoutes(instance);
      },
      { prefix: "/api/statuses" },
    );

    await fastify.register(
      async (instance) => {
        await new LabelsRoutes().getRoutes(instance);
      },
      { prefix: "/api/labels" },
    );

    await fastify.register(
      async (instance) => {
        await new RecommendationRoutes(
          config.RATE_LIMIT_LLM_REGENERATE_MAX,
        ).getRoutes(instance);
      },
      { prefix: "/api/recommendation" },
    );

    await fastify.register(
      async (instance) => {
        await new DictationVocabularyRoutes(config).getRoutes(instance);
      },
      { prefix: "/api/dictation/vocabulary" },
    );

    await fastify.register(
      async (instance) => {
        await new DictationPhrasesRoutes(config).getRoutes(instance);
      },
      { prefix: "/api/dictation/phrases" },
    );

    await fastify.register(
      async (instance) => {
        await new DictationInboxRoutes(
          config.RATE_LIMIT_DICTATION_MAX,
        ).getRoutes(instance);
      },
      { prefix: "/api/dictation/inbox" },
    );

    await fastify.register(
      async (instance) => {
        await new DictationImportRoutes(config).getRoutes(instance);
      },
      { prefix: "/api/dictation/import" },
    );

    await fastify.register(
      async (instance) => {
        await new DictationRoutes(config).getRoutes(instance);
      },
      { prefix: "/api/dictation" },
    );

    await fastify.register(
      async (instance) => {
        await new NotificationsRoutes().getRoutes(instance);
      },
      { prefix: "/api/notifications" },
    );

    await fastify.register(
      async (instance) => {
        await new CleanupRoutes().getRoutes(instance);
      },
      { prefix: "/api/cleanup" },
    );

    await fastify.register(
      async (instance) => {
        await new TaskTemplatesRoutes(config.DATA_DIR).getRoutes(instance);
      },
      { prefix: "/api/task-templates" },
    );

    // PWA share target: a shared audio file lands on the inbox, where the
    // client picks it up (browsers that support share-target POST files)
    const shareTargetRedirect = (
      req: { query?: unknown },
      res: { redirect: (url: string, code: number) => unknown },
    ) => res.redirect("/inbox", 303);
    fastify.get("/share-target", shareTargetRedirect);
    fastify.post("/share-target", shareTargetRedirect);

    fastify.register(fastifyStatic, {
      root: path.join(__dirname, "../web"),
      prefix: "/",
      etag: true,
      lastModified: true,
      setHeaders(res, filePath) {
        const name = path.basename(filePath);
        // Content-hashed build assets can be cached forever; the app shell
        // (index.html, service workers, manifest) must always be revalidated
        // so deploys and PWA updates take effect immediately
        if (filePath.includes(`${path.sep}_nuxt${path.sep}`)) {
          res.header("Cache-Control", "public, max-age=31536000, immutable");
          return;
        }
        if (
          name === "index.html" ||
          name === "sw.js" ||
          name === "sw-push.js" ||
          name === "manifest.webmanifest"
        ) {
          res.header("Cache-Control", "no-cache");
          return;
        }
        res.header("Cache-Control", "public, max-age=86400");
      },
    });

    fastify.setNotFoundHandler((request, reply) => {
      if (
        request.raw.url &&
        !request.raw.url.startsWith("/api/") &&
        !path.extname(request.raw.url)
      ) {
        return reply.sendFile("index.html");
      }
      reply.status(404).send({ error: "Not Found" });
    });

    fastify.listen({ port: config.API_PORT, host: "0.0.0.0" }, (err) => {
      if (err) {
        logger.error("Error starting API", err);
        process.exit(1);
      }
      logger.info("API Listening");
      ShutdownInstall({
        fastify,
        stopChildren: SttWhisperCppShutdown,
        closeDb: DbUtilsClose,
      });
    });
  })
  .catch((error) => {
    logger.error("Startup failed:", error.message);
    process.exit(1);
  });
