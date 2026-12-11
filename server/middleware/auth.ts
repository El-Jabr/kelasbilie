import { getUserFromEvent } from '../utils/auth'

const PUBLIC_API_PREFIXES = [
  '/api/auth/login',
  '/api/auth/logout',
  '/api/monitoring/client-log',
  '/api/_'
]

/**
 * Global Backend Auth Middleware:
 * Memastikan setiap request ke /api/** (kecuali endpoint publik) memiliki sesi JWT valid.
 * Jika token kosong / expired, cookie dihapus dan mengembalikan 401 agar frontend langsung redirect ke /login.
 */
export default defineEventHandler((event) => {
  const path = event.path || ''

  // Hanya jalankan untuk route /api/*
  if (!path.startsWith('/api/')) {
    return
  }

  // Izinkan endpoint publik & internal Nuxt
  if (PUBLIC_API_PREFIXES.some(prefix => path.startsWith(prefix))) {
    return
  }

  const user = getUserFromEvent(event)
  event.context.user = user
})
