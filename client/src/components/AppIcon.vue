<script setup lang="ts">
/** 内联 SVG 图标，线条风格，颜色跟随 currentColor */
export type IconName =
  | 'flame'
  | 'user'
  | 'lock'
  | 'eye'
  | 'eye-off'
  | 'logout'
  | 'alert'
  | 'refresh'
  | 'upload'
  | 'x'
  | 'swords'
  | 'shuffle'
  | 'arrow-left'
  | 'backshot'
  | 'play'
  | 'check'
  | 'shield'
  | 'target'
  | 'dagger'
  | 'wand'
  | 'flag'
  | 'users'
  | 'plus'
  | 'heart'
  | 'trophy'
  | 'skull'
  | 'mouse'
  | 'crown'
  | 'gem'
  | 'coin'
  | 'scope'
  | 'axe'
  | 'hammer'
  | 'zap'
  | 'sparkle'
  | 'waves'
  | 'flask'
  | 'bomb'
  | 'ankh'
  | 'bag'
  | 'store'
  | 'snowflake'
  | 'wind'
  | 'mine'
  | 'spear'
  | 'cannon'
  | 'feather'
  | 'thunder'
  | 'solar'
  | 'aegis'
  | 'taunt'
  | 'sickle'

defineProps<{ name: IconName; size?: number }>()
</script>

<template>
  <svg
    :width="size ?? 18"
    :height="size ?? 18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'flame'">
      <path
        d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"
      />
    </template>
    <template v-else-if="name === 'feather'">
      <path d="M3 21 15 9M5 19l1-8 7-7a5 5 0 0 1 7 7l-2 2h-5l1 3-3 2z"/>
    </template>
    <template v-else-if="name === 'thunder'">
      <path d="m14 2-8 11h5l-1 9 8-12h-5zM4 4 6 6M2 9h2m14 7 3 2m-3-4h4"/>
    </template>
    <template v-else-if="name === 'solar'">
      <circle cx="12" cy="12" r="6"/>
      <path d="M2 12h20M12 2v1m0 18v1M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>
    </template>
    <template v-else-if="name === 'aegis'">
      <path d="m12 2 9 5v9l-9 6-9-6V7zM12 7l1.5 3.5L17 12l-3.5 1.5L12 17l-1.5-3.5L7 12l3.5-1.5z"/>
    </template>
    <template v-else-if="name === 'taunt'">
      <path d="m12 3 6 3v6c0 4-3 7-6 9-3-2-6-5-6-9V6zM12 8v4m-9-2L1 8m2 6-2 2m20-6 2-2m-2 6 2 2" />
      <circle cx="12" cy="15.5" r="1.1" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'sickle'">
      <path d="M4 21 16 9M4 7C12-4 27 8 17 19 19 10 13 5 4 7zM5 16l3 3"/>
    </template>
    <template v-else-if="name === 'user'">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </template>
    <template v-else-if="name === 'lock'">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </template>
    <template v-else-if="name === 'eye'">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </template>
    <template v-else-if="name === 'eye-off'">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      <path d="M3 3l18 18" />
    </template>
    <template v-else-if="name === 'logout'">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </template>
    <template v-else-if="name === 'alert'">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </template>
    <template v-else-if="name === 'refresh'">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </template>
    <template v-else-if="name === 'upload'">
      <path d="M12 16V4" />
      <path d="M7 9l5-5 5 5" />
      <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    </template>
    <template v-else-if="name === 'x'">
      <path d="M18 6L6 18" />
      <path d="M6 6l12 12" />
    </template>
    <template v-else-if="name === 'swords'">
      <path d="M14.5 17.5L3 6V3h3l11.5 11.5" />
      <path d="M13 19l6-6" />
      <path d="M16 16l4 4" />
      <path d="M19 21l2-2" />
      <path d="M9.5 6.5L13 3h3v3l-3.5 3.5" />
      <path d="M5 14l4 4" />
      <path d="M7 17l-3 3" />
      <path d="M3 19l2 2" />
    </template>
    <template v-else-if="name === 'shuffle'">
      <path d="M16 3h5v5" />
      <path d="M4 20L21 3" />
      <path d="M21 16v5h-5" />
      <path d="M15 15l6 6" />
      <path d="M4 4l5 5" />
    </template>
    <template v-else-if="name === 'arrow-left'">
      <path d="M19 12H5" />
      <path d="M12 19l-7-7 7-7" />
    </template>
    <template v-else-if="name === 'backshot'">
      <path d="M11 12H2l5-4m-5 4 5 4M11 5l6 7-6 7M16 5l6 7-6 7" />
    </template>
    <template v-else-if="name === 'play'">
      <path d="M6 4l14 8-14 8z" fill="currentColor" />
    </template>
    <template v-else-if="name === 'check'">
      <path d="M20 6L9 17l-5-5" />
    </template>
    <template v-else-if="name === 'shield'">
      <path d="M12 3l7.5 3v5.5c0 4.5-3.2 8.2-7.5 9.8-4.3-1.6-7.5-5.3-7.5-9.8V6z" />
    </template>
    <template v-else-if="name === 'target'">
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </template>
    <template v-else-if="name === 'dagger'">
      <path d="M20.5 3.5l-1 4.5L11 16.5 7.5 13 16 4.5z" />
      <path d="M6 11.5l6.5 6.5" />
      <path d="M8.5 15.5L4 20" />
    </template>
    <template v-else-if="name === 'wand'">
      <path d="M4 20L14.5 9.5" />
      <path d="M17 2.5v5M14.5 5h5" />
      <path d="M20.5 11v3M19 12.5h3" />
      <path d="M9 3v3M7.5 4.5h3" />
    </template>
    <template v-else-if="name === 'flag'">
      <path d="M5 21V4" />
      <path d="M5 4h12l-2.5 4.5L17 13H5" />
    </template>
    <template v-else-if="name === 'users'">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8" />
      <path d="M18.5 14.5a6.5 6.5 0 0 1 3 5.5" />
    </template>
    <template v-else-if="name === 'plus'">
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </template>
    <template v-else-if="name === 'heart'">
      <path d="M12 20s-7.5-4.6-9.2-9.4A4.9 4.9 0 0 1 12 6.6a4.9 4.9 0 0 1 9.2 4c-1.7 4.8-9.2 9.4-9.2 9.4z" />
    </template>
    <template v-else-if="name === 'trophy'">
      <path d="M8 4h8v6a4 4 0 0 1-8 0z" />
      <path d="M8 6H5a3 3 0 0 0 3 4.5" />
      <path d="M16 6h3a3 3 0 0 1-3 4.5" />
      <path d="M12 14v4" />
      <path d="M8 21h8" />
      <path d="M9.5 18h5" />
    </template>
    <template v-else-if="name === 'mouse'">
      <rect x="6" y="3" width="12" height="18" rx="6" />
      <path d="M12 3v6" />
      <path d="M6 9.5h6" fill="currentColor" />
      <path d="M6.6 6.5A6 6 0 0 1 12 3v6.5H6z" fill="currentColor" stroke="none" opacity="0.55" />
    </template>
    <template v-else-if="name === 'skull'">
      <path d="M12 3a8 8 0 0 0-5 14.2V21h10v-3.8A8 8 0 0 0 12 3z" />
      <circle cx="9" cy="11.5" r="1.6" fill="currentColor" />
      <circle cx="15" cy="11.5" r="1.6" fill="currentColor" />
      <path d="M10.5 21v-2.5M13.5 21v-2.5" />
    </template>
    <template v-else-if="name === 'crown'">
      <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" />
    </template>
    <template v-else-if="name === 'coin'">
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="5" />
      <path d="M12 9.5v5" />
    </template>
    <template v-else-if="name === 'scope'">
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      <path d="M12 2v6M12 16v6M2 12h6M16 12h6" />
    </template>
    <template v-else-if="name === 'axe'">
      <path d="M5 20L15 10" />
      <path d="M13 4c3 0 7 3 7 7l-4 1-4-4z" />
      <path d="M11 6c-3 0-6 2-6 5l4 0" />
    </template>
    <template v-else-if="name === 'hammer'">
      <path d="M6 20l8.5-8.5" />
      <path d="M12 6l3-3 6 6-3 3z" />
      <path d="M13.5 10.5l-3-3" />
    </template>
    <template v-else-if="name === 'zap'">
      <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
    </template>
    <template v-else-if="name === 'sparkle'">
      <path d="M12 3v6M12 15v6M3 12h6M15 12h6" />
      <path d="M12 9l1 2 2 1-2 1-1 2-1-2-2-1 2-1z" fill="currentColor" />
    </template>
    <template v-else-if="name === 'waves'">
      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
      <path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9" />
      <path d="M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15" />
    </template>
    <template v-else-if="name === 'flask'">
      <path d="M9.5 3h5M10.5 3v5.5L5 18.5A1.8 1.8 0 0 0 6.6 21h10.8a1.8 1.8 0 0 0 1.6-2.5L13.5 8.5V3" />
      <path d="M7.5 15h9" />
    </template>
    <template v-else-if="name === 'bomb'">
      <circle cx="11" cy="14" r="7" />
      <path d="M15.5 9l2-2" />
      <path d="M18.5 4.5l.8-1.5M20.5 6.5l1.5-.5M19.5 3.5" />
    </template>
    <template v-else-if="name === 'ankh'">
      <path d="M12 12c-3-2.5-3.5-8 0-8s3 5.5 0 8z" />
      <path d="M12 12v10M7 13h10" />
    </template>
    <template v-else-if="name === 'bag'">
      <path d="M5 8h14l-1 13H6z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
      <path d="M9 12h6" />
    </template>
    <template v-else-if="name === 'store'">
      <path d="M4 9l1.5-5h13L20 9" />
      <path d="M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" />
      <path d="M5.5 11.5V20h13v-8.5" />
      <path d="M10 20v-5h4v5" />
    </template>
    <template v-else-if="name === 'snowflake'">
      <path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7" />
      <path d="M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5" />
    </template>
    <template v-else-if="name === 'wind'">
      <path d="M3 8h11a3 3 0 1 0-3-3" />
      <path d="M3 12h16a3 3 0 1 1-3 3" />
      <path d="M3 16h7" />
    </template>
    <template v-else-if="name === 'mine'">
      <circle cx="12" cy="14" r="6" />
      <path d="M12 8V4M8 9.5L5.5 7M16 9.5L18.5 7" />
      <circle cx="12" cy="14" r="1.8" fill="currentColor" />
    </template>
    <template v-else-if="name === 'spear'">
      <path d="M4 20L16 8" />
      <path d="M14 4l6 0 0 6-3-1-2-2z" />
      <path d="M7 13l4 4" />
    </template>
    <template v-else-if="name === 'cannon'">
      <path d="M3 13l12-6 3 5-12 6z" />
      <circle cx="8" cy="18" r="3" />
      <path d="M19 9.5l2-1" />
    </template>
    <template v-else-if="name === 'gem'">
      <path d="M6 3h12l4 6-10 12L2 9z" />
      <path d="M2 9h20" />
      <path d="M12 21L8.5 9 10 3M12 21l3.5-12L14 3" />
    </template>
  </svg>
</template>
