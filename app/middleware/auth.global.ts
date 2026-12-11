const PROTECTED_PREFIXES = ['/super-admin', '/teacher', '/student']
const VERIFY_TTL_MS = 60 * 1000 // Re-verifikasi sesi maksimal setiap 60 detik saat navigasi

/**
 * Global Route Auth Middleware:
 * Melindungi seluruh halaman di /super-admin, /teacher, dan /student (termasuk halaman yang tidak mencantumkan middleware secara eksplisit).
 * Jika sesi login habis / 401, langsung bersihkan state dan arahkan ke /login.
 */
export default defineNuxtRouteMiddleware(async (to) => {
  const isProtected = PROTECTED_PREFIXES.some(prefix => to.path.startsWith(prefix))
  if (!isProtected) {
    return
  }

  const authStore = useAuthStore()
  const isFresh = authStore.isAuthenticated && (Date.now() - authStore.lastVerifiedAt < VERIFY_TTL_MS)

  if (isFresh) {
    return
  }

  try {
    const user = await useRequestFetch()('/api/auth/me', {
      credentials: 'include'
    })
    authStore.setUser(user as any)
  } catch {
    authStore.logout()
    return navigateTo('/login', { replace: true })
  }
})
