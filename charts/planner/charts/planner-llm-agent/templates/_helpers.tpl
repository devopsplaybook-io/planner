{{/*
Expand the name of the chart.
*/}}
{{- define "planner-llm-agent.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
We truncate at 63 chars because some Kubernetes name fields are limited to
this (by the DNS naming spec). When the release name already contains the
chart name it is used as-is.
*/}}
{{- define "planner-llm-agent.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "planner-llm-agent.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels.
*/}}
{{- define "planner-llm-agent.labels" -}}
helm.sh/chart: {{ include "planner-llm-agent.chart" . }}
{{ include "planner-llm-agent.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels.
*/}}
{{- define "planner-llm-agent.selectorLabels" -}}
app.kubernetes.io/name: {{ include "planner-llm-agent.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Name of the ServiceAccount to use.
*/}}
{{- define "planner-llm-agent.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "planner-llm-agent.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Container image reference (repository:tag), tag defaulting to the appVersion.
*/}}
{{- define "planner-llm-agent.image" -}}
{{- printf "%s:%s" .Values.image.repository (default .Chart.AppVersion .Values.image.tag) }}
{{- end }}

{{/*
Planner API URL. Explicit value wins; otherwise mirror the parent chart
Service name for the default release name: http://<release>[-planner]:8080.
*/}}
{{- define "planner-llm-agent.plannerUrl" -}}
{{- if .Values.planner.url }}
{{- .Values.planner.url }}
{{- else if contains "planner" .Release.Name }}
{{- printf "http://%s:8080" .Release.Name }}
{{- else }}
{{- printf "http://%s-planner:8080" .Release.Name }}
{{- end }}
{{- end }}

{{/*
Name of the Secret holding the required PLANNER_API_KEY.
*/}}
{{- define "planner-llm-agent.apiSecretName" -}}
{{- default .Values.existingSecret.name .Values.planner.apiKeySecret.name | required "planner-llm-agent: set planner.apiKeySecret.name (or existingSecret.name) to the Secret holding PLANNER_API_KEY" }}
{{- end }}

{{/*
Name of the Secret holding the optional credentials: defaults to the API key
Secret when existingSecret.name is empty.
*/}}
{{- define "planner-llm-agent.optionalSecretName" -}}
{{- default (include "planner-llm-agent.apiSecretName" .) .Values.existingSecret.name }}
{{- end }}

{{/*
Name of the ConfigMap holding the actions YAML.
*/}}
{{- define "planner-llm-agent.actionsConfigMapName" -}}
{{- default (printf "%s-actions" (include "planner-llm-agent.fullname" .)) .Values.actions.existingConfigMap }}
{{- end }}
