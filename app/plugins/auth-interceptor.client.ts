/**
 * Client Plugin: Global $fetch 401 Interceptor
 * Jika request API manapun mengembalikan 401 Unauthorized (sesi login habis saat sedang di halaman),
 * langsung bersihkan store dan arahkan ke /login.
 */
export default defineNuxtPlugin(() => {
  let isRedirectingToLogin = false

  const originalFetch = globalThis.$fetch

  globalThis.$fetch = originalFetch.create({
    onResponseError({ request, response }) {
      const url = typeof request === 'string' ? request : String(request)

      // Abaikan 401 dari endpoint login sendiri
      if (url.includes('/api/auth/login')) {
        return
      }

      if (response.status === 401) {
        const route = useRoute()
        if (route.path === '/login' || isRedirectingToLogin) {
          return
        }

        isRedirectingToLogin = true
        const authStore = useAuthStore()
        const teacherStore = useTeacherStore()
        const studentStore = useStudentStore()

        authStore.logout()
        teacherStore.reset()
        studentStore.clearAllCache()

        try {
          const toast = useToast()
          toast.add({
            title: 'Sesi Login Berakhir',
            description: 'Sesi Anda telah habis. Silakan login kembali.',
            color: 'warning'
          })
        } catch {
          // Abaikan jika toast belum siap
        }

        Promise.resolve(navigateTo('/login', { replace: true })).finally(() => {
          setTimeout(() => {
            isRedirectingToLogin = false
          }, 1500)
        })
      }
    }
  })
})
