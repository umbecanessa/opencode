export * as ConfigExperimental from "./experimental.js"

import { Schema } from "effect"
import { NonNegativeInt, PositiveInt, optional } from "../schema.js"
import { ConfigModel } from "./model.js"
import { ConfigPolicy } from "./policy.js"

export class Info extends Schema.Class<Info>("ConfigExperimental.Info")({
  portable_shell_scanner: Schema.Boolean.pipe(optional).annotate({
    description: "Deprecated: the built-in shell permission scanner is now always enabled.",
  }),
  todo: Schema.Boolean.pipe(optional).annotate({
    description: "Enable the experimental todowrite tool. Defaults to false.",
  }),
  background_compaction: Schema.Boolean.pipe(optional).annotate({
    description:
      "Enable experimental background compaction: summarize the conversation in the background as it nears the compaction threshold, so automatic compaction does not wait for the summary. Background summaries that are never used still cost tokens. Defaults to false.",
  }),
  media_blob: Schema.Boolean.pipe(optional).annotate({
    description:
      "Store new session media once in a deduplicated blob table instead of inline in every message row. Defaults to false.",
  }),
  image_generate: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      model: ConfigModel.Selection.pipe(optional).annotate({
        description:
          "Default model for the experimental_image_generate tool when the agent doesn't choose one, as providerID/modelID. Falls back to automatic selection when it isn't available.",
      }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description:
        "Settings for the experimental_image_generate tool, which is offered while a connected provider has an image model.",
    }),
  schedules: Schema.Boolean.pipe(optional).annotate({
    description: "Enable experimental scheduled tasks that wake a session with a prompt. Defaults to false.",
  }),
  scrum: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      idle_project_days: NonNegativeInt.pipe(optional).annotate({
        description:
          "How many days a project can go without activity before the coordinator reports it as idle. Defaults to 3.",
      }),
      scan_hours: PositiveInt.pipe(optional).annotate({
        description:
          "How often the periodic scans run (daily digest, unclaimed todos, idle projects), in hours. Defaults to 6.",
      }),
    }),
  ])
    .pipe(optional)
    .annotate({
      description:
        "Enable the scrum coordinator: adopts a hidden-by-default session running the scrum agent and feeds it coalesced wakes (sessions ending with open todos, unclaimed todos, idle projects). Defaults to false; a settings block also enables it and tunes the idle threshold and scan cadence.",
    }),
  artifacts: Schema.Boolean.pipe(optional).annotate({
    description: "Enable experimental artifacts backed by pluggable providers. Defaults to false.",
  }),
  memory: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      embedding: Schema.Struct({
        url: Schema.String.pipe(optional).annotate({
          description:
            "Base URL of an OpenAI-compatible embeddings endpoint, e.g. http://127.0.0.1:8000/v1 for a local vLLM server. Defaults to http://127.0.0.1:8000/v1.",
        }),
        model: Schema.String.pipe(optional).annotate({
          description:
            "Embedding model id served at that endpoint. When omitted, the first model served whose name suggests embeddings (or the only model served) is used.",
        }),
      }).pipe(optional),
    }),
  ])
    .pipe(optional)
    .annotate({
      description:
        "Enable the experimental per-project knowledge graph: memory tools, automatic capture at session idle, and an injected project card. Enabled by default; set false to disable. With an embedding block, recall also uses semantic similarity against a local embeddings endpoint.",
    }),
  voice: Schema.Union([
    Schema.Boolean,
    Schema.Struct({
      transcribe: Schema.Struct({
        url: Schema.String.pipe(optional).annotate({
          description:
            "Base URL of an OpenAI-compatible speech-to-text endpoint (POST /audio/transcriptions), e.g. http://127.0.0.1:8080/v1 for a local whisper.cpp server or http://127.0.0.1:5001/v1 for faster-whisper's OpenAI mode. Defaults to http://127.0.0.1:8080/v1.",
        }),
        model: Schema.String.pipe(optional).annotate({
          description: "Model id sent to the transcription endpoint. Defaults to whisper-1.",
        }),
      }).pipe(optional),
    }),
  ])
    .pipe(optional)
    .annotate({
      description:
        "Settings for voice-note ingest from external recorders, including server-side transcription of uploaded audio through a local OpenAI-compatible whisper endpoint. Enabled by default; set false to disable voice transcription.",
    }),
  subagent_depth: NonNegativeInt.pipe(optional).annotate({
    description: "Maximum subagent nesting depth. Defaults to 1.",
  }),
  spawn_model: Schema.String.pipe(optional).annotate({
    description:
      'Model ("providerID/modelID[#variant]") used for sessions an agent creates when neither an explicit model nor an agent or parent model applies. Defaults to the fork spawn default; set to "" to fall back to each server\'s own default model instead.',
  }),
  location_idle_timeout: Schema.Union([Schema.DurationFromString, Schema.Literal(false)])
    .pipe(optional)
    .annotate({
      description:
        'How long a location can go without session activity before its services are unloaded. Running sessions and background jobs keep a location loaded. Set to false to never unload (default: "60 minutes")',
    }),
  policies: ConfigPolicy.Info.pipe(Schema.Array, optional).annotate({
    description: "Deprecated: use top-level policies. Ordered policies controlling access to configured resources",
  }),
}) {}
