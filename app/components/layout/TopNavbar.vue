<script setup lang="ts">
import { LazyModalLogout } from '#components'

const props = withDefaults(defineProps<{
  title?: string
  subtitle?: string
  roleLabel?: string
}>(), {
  title: 'Kelas Bilie',
  subtitle: 'Sistem Informasi Akademik',
  roleLabel: 'SISWA'
})

const emit = defineEmits<{
  (e: 'toggleSidebar'): void
}>()

const authStore = useAuthStore()
const teacherStore = useTeacherStore()
const studentStore = useStudentStore()
const overlay = useOverlay()
const modal = overlay.create(LazyModalLogout)
const isLoggingOut = ref(false)

const homeLink = computed(() => {
  if (!authStore.isAuthenticated || !authStore.user) return '/'
  const role = String(authStore.user.role).toUpperCase()
  if (role === 'SUPER_ADMIN') return '/super-admin'
  if (role === 'ADMIN' || role === 'TEACHER') return '/teacher'
  if (role === 'STUDENT') return '/student'
  return '/'
})

const profileLink = computed(() => {
  if (props.roleLabel === 'GURU') return '/teacher/profile'
  if (props.roleLabel === 'SISWA') return '/student/profile'
  return '/super-admin/settings'
})

const avatarSeed = computed(() => {
  if (props.roleLabel === 'GURU') return 'teacher'
  if (props.roleLabel === 'SISWA') return 'student'
  return 'admin'
})

async function handleLogout() {
  const confirmed = await modal.open()
  if (confirmed) {
    isLoggingOut.value = true
    try {
      await $fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include'
      })
      authStore.logout()
      teacherStore.reset()
      studentStore.clearAllCache()
      await navigateTo('/login')
    } catch (err) {
      console.error('[TopNavbar] Logout error:', err)
    } finally {
      isLoggingOut.value = false
    }
  }
}
</script>

<template>
  <header class="h-16 bg-gradient-to-r from-[#0b6476] via-[#095565] to-[#062f38] dark:from-[#062f38] dark:via-[#073a45] dark:to-[#041f26] text-white sticky top-0 z-20 flex items-center justify-between px-4 sm:px-6 shadow-md transition-colors select-none shrink-0 border-b border-teal-500/30">
    <!-- Left Section: Toggle & Page Title -->
    <div class="flex items-center gap-3 min-w-0">
      <!-- Desktop Sidebar Collapse Toggle Button -->
      <UDashboardSidebarCollapse class="hidden lg:inline-flex text-white hover:bg-white/10 cursor-pointer" />

      <!-- Mobile Menu Toggle Button -->
      <UDashboardSidebarToggle
        class="lg:hidden text-white hover:bg-white/10 cursor-pointer"
        aria-label="Toggle Sidebar Menu"
        @click="emit('toggleSidebar')"
      />

      <!-- Page Breadcrumb / Title -->
      <div class="flex items-center gap-2 min-w-0">
        <span class="hidden sm:inline-block text-xs text-teal-200/90 font-semibold uppercase tracking-wider shrink-0">
          {{ roleLabel }} /
        </span>
        <h1 class="text-sm sm:text-base font-bold text-white truncate">
          {{ title }}
        </h1>
      </div>
    </div>

    <!-- Center Section (Optional Slot) -->
    <div class="hidden xl:flex items-center gap-4">
      <slot name="center" />
    </div>

    <!-- Right Section: Theme Toggle, User Profile & Actions -->
    <div class="flex items-center gap-2 sm:gap-3">
      <!-- Role Pill Badge -->
      <div class="hidden lg:flex items-center gap-1.5 px-3 py-1 rounded-full bg-teal-950/35 border border-teal-400/30 text-[11px] font-semibold text-teal-100">
        <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
        <span>Portal {{ roleLabel === 'GURU' ? 'Pengajar' : roleLabel === 'SISWA' ? 'Siswa' : 'Admin' }}</span>
      </div>

      <!-- Color Mode Toggle -->
      <UColorModeButton class="text-white hover:bg-white/10 cursor-pointer" />

      <div class="h-6 w-px bg-teal-500/40 mx-1" />

      <!-- User Profile Dropdown -->
      <div
        v-if="authStore.user"
        class="flex items-center gap-2"
      >
        <div class="hidden md:flex flex-col text-right">
          <span class="text-xs font-bold text-white truncate max-w-[160px]">
            {{ authStore.user.fullname }}
          </span>
          <span class="text-[10px] text-teal-200 font-semibold uppercase tracking-wider">
            {{ roleLabel }}
          </span>
        </div>

        <UDropdownMenu
          :items="[
            [{
              label: authStore.user.fullname,
              slot: 'account',
              disabled: true
            }],
            [{
              label: 'Dashboard',
              icon: 'i-lucide-layout-dashboard',
              to: homeLink
            }, {
              label: 'Profil Saya',
              icon: 'i-lucide-user',
              to: profileLink
            }],
            [{
              label: 'Logout',
              icon: 'i-lucide-log-out',
              color: 'error',
              onSelect: handleLogout
            }]
          ]"
        >
          <UAvatar
            :src="`https://i.pravatar.cc/150?u=${avatarSeed}`"
            :alt="authStore.user?.fullname || 'Pengguna'"
            size="sm"
            class="cursor-pointer ring-2 ring-teal-300/60 hover:ring-emerald-300 transition-all"
          />
        </UDropdownMenu>
      </div>

      <div
        v-else
        class="flex items-center gap-2"
      >
        <UButton
          to="/login"
          label="Masuk"
          icon="i-lucide-log-in"
          color="primary"
          variant="solid"
          size="sm"
          class="font-bold cursor-pointer"
        />
      </div>
    </div>
  </header>
</template>
