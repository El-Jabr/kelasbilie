import { checkAndRunAutoSync } from '../utils/moodleSync'

/**
 * Nitro Server Plugin untuk Sinkronisasi Nilai Moodle Otomatis di Background.
 * Mengecek konfigurasi SchoolSetting (syncEnabled & syncInterval) setiap 60 detik.
 */
export default defineNitroPlugin((nitroApp) => {
  // Jangan jalankan scheduler saat prerender/build atau testing
  if (import.meta.prerender || process.env.VITEST) {
    return
  }

  const TICK_INTERVAL_MS = 60 * 1000 // cek setiap 1 menit

  // Jalankan pengecekan pertama 30 detik setelah server startup agar tidak membebani boot
  const startupTimer = setTimeout(() => {
    checkAndRunAutoSync().catch((err) => {
      console.error('[MoodleAutoSync Plugin] Startup check error:', err)
    })
  }, 30 * 1000)

  if (typeof startupTimer.unref === 'function') {
    startupTimer.unref()
  }

  const intervalTimer = setInterval(() => {
    checkAndRunAutoSync().catch((err) => {
      console.error('[MoodleAutoSync Plugin] Scheduled check error:', err)
    })
  }, TICK_INTERVAL_MS)

  if (typeof intervalTimer.unref === 'function') {
    intervalTimer.unref()
  }

  nitroApp.hooks.hook('close', () => {
    clearTimeout(startupTimer)
    clearInterval(intervalTimer)
  })
})
