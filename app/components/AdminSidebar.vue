<script setup lang="ts">
import { LazyModalLogout } from '#components'

defineProps<{
  isMobile?: boolean
}>()

defineEmits<{
  (e: 'close'): void
}>()

const route = useRoute()
const authStore = useAuthStore()

const overlay = useOverlay()
const modal = overlay.create(LazyModalLogout)
const loading = ref(false)

const user = computed(() => ({
  name: authStore.user?.fullname ?? 'Admin',
  email: authStore.user?.email ?? '',
  role: authStore.user?.role ?? 'ADMIN'
}))

// Navigation groups kompak bergaya EduBilter dengan sub-menu collapsible
const navGroups = computed(() => {
  const role = String(authStore.user?.role || '').toUpperCase()

  if (role === 'SUPER_ADMIN' || role === 'ADMIN') {
    const isSuperAdmin = role === 'SUPER_ADMIN'

    const masterChildren = []
    if (isSuperAdmin) {
      masterChildren.push({
        label: 'Users',
        to: '/super-admin/master/users',
        active: route.path.startsWith('/super-admin/master/users')
      })
    }
    masterChildren.push(
      {
        label: 'Guru',
        to: '/super-admin/master/guru',
        active: route.path.startsWith('/super-admin/master/guru')
      },
      {
        label: 'Siswa',
        to: '/super-admin/master/siswa',
        active: route.path.startsWith('/super-admin/master/siswa')
      }
    )

    const akademikChildren = [
      {
        label: 'Kalender Akademik',
        to: '/super-admin/akademik/kalender',
        active: route.path.startsWith('/super-admin/akademik/kalender')
      },
      {
        label: 'Kelas',
        to: '/super-admin/akademik/kelas',
        active: route.path.startsWith('/super-admin/akademik/kelas')
      },
      {
        label: 'Mata Pelajaran',
        to: '/super-admin/akademik/mata-pelajaran',
        active: route.path.startsWith('/super-admin/akademik/mata-pelajaran')
      },
      {
        label: 'Penugasan Kelas',
        to: '/super-admin/akademik/penugasan',
        active: route.path.startsWith('/super-admin/akademik/penugasan')
      },
      {
        label: 'Pembagian Kelas Siswa',
        to: '/super-admin/akademik/pembagian-kelas',
        active: route.path.startsWith('/super-admin/akademik/pembagian-kelas')
      }
    ]

    const moodleChildren = [
      {
        label: 'Cek Nilai Per Kelas',
        to: '/super-admin/moodle/nilai',
        active: route.path.startsWith('/super-admin/moodle/nilai')
      },
      {
        label: 'Export Rekap Nilai',
        to: '/super-admin/moodle/rekap-export',
        active: route.path.startsWith('/super-admin/moodle/rekap-export')
      },
      {
        label: 'Course Moodle',
        to: '/super-admin/moodle/course',
        active: route.path.startsWith('/super-admin/moodle/course')
      }
    ]

    if (isSuperAdmin) {
      moodleChildren.push({
        label: 'Sinkronisasi Moodle',
        to: '/super-admin/moodle/sinkronisasi',
        active: route.path.startsWith('/super-admin/moodle/sinkronisasi')
      })
    }

    const aiChildren = [
      {
        label: 'Analisis Kelas',
        to: '/super-admin/ai/analisis-kelas',
        active: route.path.startsWith('/super-admin/ai/analisis-kelas')
      },
      {
        label: 'Analisis Siswa',
        to: '/super-admin/ai/analisis-siswa',
        active: route.path.startsWith('/super-admin/ai/analisis-siswa')
      }
    ]

    const managementItems: Array<Record<string, unknown>> = [
      {
        label: 'Master Data',
        icon: 'i-lucide-database',
        defaultOpen: masterChildren.some(c => c.active),
        children: masterChildren
      },
      {
        label: 'Akademik',
        icon: 'i-lucide-calendar-days',
        defaultOpen: akademikChildren.some(c => c.active),
        children: akademikChildren
      },
      {
        label: 'Nilai & Moodle',
        icon: 'i-lucide-cable',
        defaultOpen: moodleChildren.some(c => c.active),
        children: moodleChildren
      },
      {
        label: 'Analisis AI',
        icon: 'i-lucide-sparkles',
        defaultOpen: aiChildren.some(c => c.active),
        children: aiChildren
      }
    ]

    if (isSuperAdmin) {
      const systemChildren = [
        {
          label: 'Activity Log',
          to: '/super-admin/monitoring/activity-log',
          active: route.path.startsWith('/super-admin/monitoring/activity-log')
        },
        {
          label: 'Debugging (Pino)',
          to: '/super-admin/monitoring/debugging',
          active: route.path.startsWith('/super-admin/monitoring/debugging')
        },
        {
          label: 'Settings',
          to: '/super-admin/settings',
          active: route.path.startsWith('/super-admin/settings')
        }
      ]

      managementItems.push({
        label: 'Sistem',
        icon: 'i-lucide-settings',
        defaultOpen: systemChildren.some(c => c.active),
        children: systemChildren
      })
    }

    return [
      {
        title: 'Menu Utama',
        items: [
          {
            label: 'Dashboard',
            icon: 'i-lucide-home',
            to: '/super-admin',
            active: route.path === '/super-admin'
          },
          {
            label: 'Portal Mengajar (Guru)',
            icon: 'i-lucide-graduation-cap',
            to: '/teacher',
            active: route.path.startsWith('/teacher')
          }
        ]
      },
      {
        title: 'Manajemen',
        items: managementItems
      }
    ]
  }

  // Fallback for Teacher
  return [
    {
      title: 'Menu Guru',
      items: [
        {
          label: 'Dashboard',
          icon: 'i-lucide-home',
          to: '/teacher',
          active: route.path === '/teacher'
        },
        {
          label: 'Kelas Mengajar',
          icon: 'i-lucide-book-open',
          to: '/teacher/classes',
          active: route.path.startsWith('/teacher/classes')
        },
        {
          label: 'Profil Saya',
          icon: 'i-lucide-user',
          to: '/teacher/profile',
          active: route.path === '/teacher/profile'
        }
      ]
    }
  ]
})

async function handleLogout() {
  const confirmed = await modal.open()
  loading.value = true

  if (confirmed) {
    try {
      await $fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include'
      })
      authStore.logout()
      await navigateTo('/login')
    } catch (error) {
      console.error('[AdminSidebar] Logout gagal:', error)
    } finally {
      loading.value = false
    }
  } else {
    loading.value = false
  }
}
</script>

<template>
  <UDashboardSidebar
    collapsible
    :ui="{
      body: 'no-scrollbar'
    }"
  >
    <!-- Sidebar Header / Logo -->
    <template #header="{ collapsed }">
      <NuxtLink
        to="/super-admin"
        class="flex items-center gap-3 w-full"
      >
        <img
          src="/logo.png?v=20261211"
          alt="Kelas Bilie"
          :class="[
            'rounded-xl object-contain shrink-0 bg-white p-1 border border-slate-200 dark:border-slate-700 shadow-xs transition-all',
            collapsed ? 'w-9 h-9' : 'w-11 h-11'
          ]"
        >
        <div
          v-show="!collapsed"
          class="flex flex-col truncate"
        >
          <span class="font-bold text-base leading-none text-slate-900 dark:text-white truncate">Kelas Bilie</span>
          <span class="text-[10px] font-semibold tracking-wider uppercase text-teal-600 dark:text-teal-400 mt-0.5 truncate">
            {{ user.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Admin Panel' }}
          </span>
        </div>
      </NuxtLink>
    </template>

    <template #default="{ collapsed }">
      <!-- Navigation List -->
      <div class="flex-1 overflow-y-auto no-scrollbar py-3 space-y-4">
        <div
          v-for="(group, idx) in navGroups"
          :key="idx"
          class="space-y-1"
        >
          <p
            v-if="group.title && !collapsed"
            class="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2"
          >
            {{ group.title }}
          </p>
          <UNavigationMenu
            :items="group.items"
            :collapsed="collapsed"
            :tooltip="collapsed"
            orientation="vertical"
            class="w-full"
          />
        </div>
      </div>
    </template>

    <!-- Sidebar Footer / User Profile -->
    <template #footer="{ collapsed }">
      <div class="flex items-center justify-between gap-2 w-full">
        <div
          v-show="!collapsed"
          class="flex items-center gap-2.5 min-w-0"
        >
          <UAvatar
            src="https://i.pravatar.cc/150?u=admin"
            alt="User Avatar"
            size="sm"
          />
          <div class="flex flex-col truncate">
            <span class="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {{ user.name }}
            </span>
            <span class="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {{ user.email || 'Admin' }}
            </span>
          </div>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <UButton
            icon="i-lucide-log-out"
            color="error"
            variant="ghost"
            size="xs"
            title="Logout"
            class="shrink-0 cursor-pointer"
            :loading="loading"
            @click="handleLogout"
          />
        </div>
      </div>
    </template>
  </UDashboardSidebar>
</template>

<style scoped>
:deep([data-slot="body"]),
:deep(.no-scrollbar),
.no-scrollbar {
  -ms-overflow-style: none !important;
  scrollbar-width: none !important;
}

:deep([data-slot="body"])::-webkit-scrollbar,
:deep(.no-scrollbar)::-webkit-scrollbar,
.no-scrollbar::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}
</style>
