<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { Role } from '../../../shared/protocol'
import { SWORD_HEROES, isSwordHero, portraitUrl, type SwordHero } from '@/game/animeHeroes'
import { roleInfo } from '@/game/roles'
import { liveRoles } from '@/net/GameClient'
import AppIcon from './AppIcon.vue'
import SwordPortrait from './SwordPortrait.vue'
import SwordModel from './SwordModel.vue'

const props = defineProps<{ selected: Role; canEquip: boolean }>()
const emit = defineEmits<{ close: []; choose: [role: SwordHero, equip: boolean] }>()
const dialog = ref<HTMLDialogElement>()
const role = ref<SwordHero>(isSwordHero(props.selected) ? props.selected : SWORD_HEROES[0])
const showModel = ref(false)
const info = computed(() => roleInfo(role.value))
const stats = computed(() => liveRoles[role.value])

function browse(step: number) {
  const count = SWORD_HEROES.length
  role.value = SWORD_HEROES[(SWORD_HEROES.indexOf(role.value) + count + step) % count]
}
onMounted(() => dialog.value?.showModal())
</script>

<template>
  <dialog ref="dialog" aria-label="剑士全身立绘" :style="{ '--tone': info.css }"
          @close="emit('close')" @click.self="dialog?.close()"
          @keydown.left.prevent="browse(-1)" @keydown.right.prevent="browse(1)">
    <section>
      <div class="art">
        <SwordModel v-if="showModel" :role="role" :name="info.name" />
        <img v-else :src="portraitUrl(role)" :alt="info.name + '全身立绘'" />
        <button class="view-mode" @click="showModel = !showModel">
          <AppIcon :name="showModel ? 'arrow-left' : 'refresh'" :size="14" />
          {{ showModel ? '看立绘' : '3D 模型' }}
        </button>
      </div>
      <button class="dismiss" aria-label="关闭立绘" @click="dialog?.close()"><AppIcon name="x" /></button>
      <div class="details">
        <div class="identity">
          <div class="class-name"><AppIcon name="swords" :size="16" />单手剑</div>
          <h2 aria-live="polite">{{ info.name }}</h2>
        </div>
        <div class="choices" aria-label="切换立绘">
          <button v-for="id in SWORD_HEROES" :key="id" :aria-pressed="role === id"
                  :aria-label="roleInfo(id).name" @click="role = id">
            <SwordPortrait :role="id" />
            <span>{{ roleInfo(id).name }}</span>
          </button>
        </div>
        <div class="stats">
          <small>基础属性</small>
          <dl>
            <div><dt>生命</dt><dd>{{ stats.maxHp }}</dd></div>
            <div><dt>普攻</dt><dd>{{ stats.damage }}</dd></div>
            <div><dt>间隔</dt><dd>{{ stats.cooldown / 1000 }} 秒</dd></div>
          </dl>
          <p>三位剑士的基础属性相同，闯关和 BOSS 挑战中可分别配装。</p>
        </div>
        <div class="actions">
          <button class="btn btn-primary" @click="emit('choose', role, false)">
            <AppIcon name="check" :size="16" />{{ role === selected ? '确认选择' : '选用' + info.name }}
          </button>
          <button v-if="canEquip" class="btn btn-ghost" @click="emit('choose', role, true)">
            <AppIcon name="bag" :size="16" />配装
          </button>
        </div>
      </div>
    </section>
  </dialog>
</template>

<style scoped>
dialog {
  padding:0;
  max-width:none;
  max-height:none;
  width:min(95vw, calc(62dvh + 320px));
  background:#101b34;
  color:var(--text);
  border:1px solid color-mix(in srgb,var(--tone) 42%,#26314b);
  border-radius:14px;
  overflow:hidden;
  box-shadow:0 24px 120px #040a22aa;
}
dialog::backdrop { background:#02091bcc; backdrop-filter:blur(9px) }
section { display:flex; height:min(92dvh, calc(142.5vw - 428px)) }
.view-mode {
  position:absolute; left:3%; top:2%; border:1px solid #fff5; background:#07132dd9;
  display:flex; align-items:center; gap:5px; color:#fff; font-size:12px; border-radius:22px; padding:8px 12px
}
.view-mode:hover { border-color:var(--tone) }
.art { position:relative; flex:1; min-width:0; background:#0b142b }
.art img { display:block; width:100%; height:100%; object-fit:contain }
button { cursor:pointer }
.dismiss {
  display:grid;
  place-items:center;
  position:absolute;
  top:12px;
  right:12px;
  width:38px;
  height:38px;
  border:1px solid #ffffff45;
  background:#08132cba;
  border-radius:50%;
}
.details {
  display:flex;
  flex-direction:column;
  justify-content:safe center;
  width:clamp(265px, 36vw, 320px);
  padding:50px 24px 24px;
  gap:24px;
  overflow:auto;
  background:radial-gradient(ellipse at top left, color-mix(in srgb, var(--tone) 20%, transparent), transparent 75%);
}
.class-name { display:flex; align-items:center; gap:6px; font-size:13px; color:var(--tone); letter-spacing:.14em }
h2 { font-size:36px; letter-spacing:.12em; margin:3px 0 0 }
.choices { display:flex; gap:9px }
.choices button {
  flex:1;
  display:grid;
  gap:5px;
  padding:5px 5px 7px;
  background:#0f1c36;
  border:1px solid var(--border);
  border-radius:8px;
  font-size:13px;
  color:var(--text-muted);
}
.choices .portrait-crop { width:100%; --crop-radius:4px; --crop-zoom:340%; --crop-y:41% }
.choices button[aria-pressed=true],.choices button:hover { color:var(--tone); border-color:currentColor }
.choices button[aria-pressed=true] { background:color-mix(in srgb,var(--tone) 13%, #111831) }
.stats { padding-top:16px; border-top:1px solid var(--border) }
small, dt, p { color:var(--text-muted); font-size:12px }
dl { display:flex; justify-content:space-between; gap:10px; margin:12px 0 }
dd { margin:4px 0 0; font:600 16px var(--mono) }
p { margin:0; line-height:1.7 }
.actions { display:flex; gap:10px; align-items:center; padding-bottom:5px }
.actions button { padding:10px 12px; gap:5px; font-size:13px }
.actions button:first-child { flex:1 }
@media(max-width:640px) and (orientation:portrait) {
  dialog { width:min(95vw, calc((96dvh - 148px) * 2/3)) }
  section { height:auto; flex-direction:column }
  .art { aspect-ratio:2/3; flex:auto; width:100% }
  .stats,.choices span:last-child { display:none }
  .details {
    width:100%; padding:12px 16px; gap:12px;
    display:grid; grid-template-columns:1fr 60%; align-items:center
  }
  .choices { gap:6px }
  .choices button { padding:3px; gap:0 }
  h2 { font-size:24px }
  .class-name { font-size:11px; letter-spacing:0 }
  .actions { grid-column:1/-1 }
}
@media(max-height:540px) and (orientation:portrait) {
  dialog { width:min(95vw, calc((96dvh - 100px) * 2/3)) }
  .details { padding:6px; gap:6px }
  .identity { display:none }
  .choices { grid-column:1/-1; max-width:134px; margin:auto }
  .actions button { padding:5px }
}
@media(max-width:640px) and (orientation:landscape), (max-height:545px) and (orientation:landscape) {
  dialog { width:min(95vw, calc(62dvh + 280px)) }
  section { height:93dvh }
  .stats { display:none }
  h2 { font-size:25px }
  .details { width:min(51%,280px); gap:12px; padding:18px }
  .choices { max-width:200px }
}
</style>
