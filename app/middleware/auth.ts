const VERIFY_TTL_MS = 60 * 1000

/**
 * Named Middleware: auth.ts
 * Bekerja selaras dengan auth.global.ts (tidak double-fetch jika sesi baru diverifikasi).
 */
export default defineNuxtRouteMiddleware(async () => {
  const authStore = useAuthStore()

  if (authStore.isAuthenticated && (Date.now() - authStore.lastVerifiedAt < VERIFY_TTL_MS)) {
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
