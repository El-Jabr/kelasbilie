import { defineStore } from 'pinia'
import type { User } from '~~/prisma/generated/client'

/**
 * Auth Store — satu-satunya tempat menyimpan state autentikasi user.
 *
 * ATURAN: Jangan gunakan useState('user') di mana pun di aplikasi ini.
 * Selalu gunakan useAuthStore() untuk membaca atau mengubah state user.
 *
 * Cara pakai:
 *   const authStore = useAuthStore()
 *   authStore.user         → data user yang sedang login (atau null)
 *   authStore.isAuthenticated → true jika user sudah login
 *   authStore.setUser(data)   → simpan data user setelah login
 *   authStore.logout()        → hapus semua data user
 */
export const useAuthStore = defineStore('auth', () => {
  const user = ref<any | null>(null)
  const token = ref<string | null>(null)
  const lastVerifiedAt = ref<number>(0)

  const isAuthenticated = computed(() => !!user.value)

  function setUser(data: any | null) {
    user.value = data
    lastVerifiedAt.value = data ? Date.now() : 0
    console.debug('[AuthStore] setUser dipanggil:', data?.username ?? 'null')
  }

  /**
   * Simpan JWT token string ke store.
   * Catatan: Token sebenarnya sudah aman di HTTP-only Cookie.
   * Fungsi ini jarang dipakai — hanya jika ada kebutuhan khusus.
   *
   * @param jwt - String JWT token dari server
   */
  function setToken(jwt: string) {
    token.value = jwt
    console.debug('[AuthStore] setToken dipanggil')
  }

  /**
   * Hapus semua data user dan token dari store (logout).
   * Dipanggil dari: middleware/auth.ts (jika fetch /api/auth/me gagal)
   *                 tombol logout di UI
   *
   * Catatan: Fungsi ini HANYA mengosongkan state di frontend.
   * Untuk menghapus cookie di server, panggil POST /api/auth/logout secara terpisah.
   */
  function logout() {
    user.value = null
    token.value = null
    lastVerifiedAt.value = 0
    console.debug('[AuthStore] logout dipanggil — state user dikosongkan')
  }

  // Kembalikan semua state dan fungsi agar bisa diakses dari luar store
  return {
    user, // ref: data user (baca saja dari luar, jangan diubah langsung)
    token, // ref: JWT token string (jarang dipakai)
    lastVerifiedAt, // ref: timestamp terakhir sesi diverifikasi ke server
    isAuthenticated, // computed: boolean, true jika user sudah login
    setUser, // function: simpan data user
    setToken, // function: simpan token
    logout // function: hapus semua data (client-side logout)
  }
})
