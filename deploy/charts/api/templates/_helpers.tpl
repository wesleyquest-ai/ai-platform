{{- define "api.name" -}}api{{- end }}
{{- define "api.fullname" -}}{{ .Release.Name }}{{- end }}
{{- define "api.labels" -}}
app.kubernetes.io/name: {{ include "api.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: ai-platform
{{- end }}

