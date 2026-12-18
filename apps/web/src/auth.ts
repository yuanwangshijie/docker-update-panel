const TOKEN_KEY = 'dc_token'

export function setToken(value: string) {
  localStorage.setItem(TOKEN_KEY, value)
}

export function logout() {
  localStorage.removeItem(TOKEN_KEY)
}
