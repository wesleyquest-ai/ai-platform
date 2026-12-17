setting() {
  local value
  value=$(awk -v key="$1" 'index($0,key "=")==1 {print substr($0,length(key)+2);exit}' .env)
  value=${value%\"}; value=${value#\"}
  value=${value%\'}; value=${value#\'}
  printf '%s' "${value:-${2:-}}"
}
