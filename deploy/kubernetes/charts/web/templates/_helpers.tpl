{{- define "web.name" -}}web{{- end }}
{{- define "web.fullname" -}}{{ .Release.Name }}{{- end }}
{{- define "web.labels" -}}
app.kubernetes.io/name: {{ include "web.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: ai-platform
{{- end }}
