<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch, type Directive } from "vue";

import {
  getCategories,
  registerShare,
  searchGifs,
  type KlipyCategory,
  type KlipyGif,
} from "@/libs/klipy";

import { useConfigStore } from "../../stores/config";

const emit = defineEmits<{
  send: [url: string, title: string, slug: string];
}>();

const SEARCH_DELAY = 300;

const config = useConfigStore();

const search = ref("");
const results = ref<KlipyGif[]>([]);
const categories = ref<KlipyCategory[]>([]);

let page = 0;
let hasNext = false;
let loading = false;
// Changes with every search, so late responses to older ones are ignored.
let searchId = 0;
let searchTimer: ReturnType<typeof setTimeout> | undefined;

// Custom scroll directive
const vScroll: Directive<HTMLElement, () => void> = {
  created: (el, binding) => {
    const f = function () {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight) {
        binding.value();
      }
    };
    el.addEventListener("scroll", f);
    // Store reference for cleanup
    (el as any).__scrollHandler = f;
  },
  unmounted: (el) => {
    const f = (el as any).__scrollHandler;
    if (f) {
      el.removeEventListener("scroll", f);
      delete (el as any).__scrollHandler;
    }
  },
};

watch(search, (query) => {
  searchId++;
  clearTimeout(searchTimer);
  results.value = [];
  page = 0;
  hasNext = query.trim() !== "";
  loading = false;

  if (hasNext) {
    searchTimer = setTimeout(loadMore, SEARCH_DELAY);
  }
});

async function loadMore() {
  if (loading || !hasNext) return;

  const id = searchId;
  loading = true;

  try {
    const next = await searchGifs(search.value.trim(), page + 1, config.lang);

    if (id !== searchId) return;

    results.value.push(...next.data);
    page++;
    hasNext = next.has_next;
  } catch (error) {
    console.error(error);
  } finally {
    if (id === searchId) {
      loading = false;
    }
  }
}

function send(gif: KlipyGif) {
  registerShare(gif.slug, search.value.trim()).catch(console.error);
  emit("send", gif.file.md.gif.url, gif.title, gif.slug);
  search.value = "";
}

onMounted(async () => {
  try {
    categories.value = await getCategories(config.lang);
  } catch (error) {
    console.error(error);
  }
});

onUnmounted(() => {
  clearTimeout(searchTimer);
});
</script>

<template>
  <div class="gifpicker">
    <header>
      <div>
        <span
          :class="{ invisible: search === '' }"
          class="i-mdi-arrow-back mr-[0.25em] cursor-pointer text-2xl color-white"
          @click="search = ''"
        />
        <div>
          <input
            v-model="search"
            :placeholder="$t('gifpicker.searchklipy' /* Search KLIPY */)"
          />
          <span class="i-mdi-search text-2xl color-white" />
        </div>
      </div>
    </header>
    <div class="gifpicker_container">
      <div>
        <div>
          <div
            v-if="search !== '' && results.length"
            v-scroll="loadMore"
            class="grid"
          >
            <div
              v-for="gif in results"
              :key="gif.slug"
              class="grid_images"
              :style="`background-image: url(${gif.file.sm.gif.url})`"
              @click="send(gif)"
            />
          </div>
          <div
            v-else-if="categories.length"
            class="grid"
          >
            <div
              v-for="category in categories"
              :key="category.query"
              class="grid_images"
              :style="`background-image: url(${category.preview_url})`"
              @click="search = category.query"
            >
              <div class="searchterm" />
              {{ category.category }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="css">
.gifpicker {
  height: calc(100% - 9px);
}

header {
  position: relative;
  padding-left: 1.25rem;
  padding-right: 1.25rem;
  padding-top: 0.5rem;
  padding-bottom: 1.25rem;
  background-color: var(--gif-picker-light-bg);
  width: 100%;
  height: 60px;
  box-shadow:
    0 10px 15px -3px rgba(0, 0, 0, 0.1),
    0 4px 6px -2px rgba(0, 0, 0, 0.05);
  -webkit-app-region: no-drag;
}

header div {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}

header div div {
  display: flex;
  overflow: hidden;
  padding-right: 0.5rem;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  border-radius: 0.375rem;
  background-color: var(--gif-picker-dark-bg);
}

header div div input {
  all: unset;
  text-align: left;
  padding-top: 0.5rem;
  padding-bottom: 0.5rem;
  padding-left: 0.75rem;
  padding-right: 0.75rem;
  color: white;
  background-color: var(--gif-picker-dark-bg);
  font-size: 0.875rem;
  line-height: 1.25rem;
  width: 100%;
  outline: 2px solid transparent;
  outline-offset: 2px;
  user-select: all;
  pointer-events: all;
}

span.invisible {
  all: unset;
  opacity: 0;
}

.gifpicker_container {
  display: flex;
  height: calc(100% - 50px);
}

.gifpicker_container div {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background-color: var(--gif-picker-dark-bg);
}

.gifpicker_container div div {
  overflow: auto;
  position: relative;
  padding: 1rem;
  width: 100%;
  height: 100%;
}

.gifpicker_container div div .grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
  grid-auto-flow: row;
  grid-auto-rows: auto;
}

.gifpicker_container div div .grid .grid_images {
  width: 200px;
  display: flex;
  overflow: hidden;
  position: relative;
  background-size: cover;
  transition-property:
    background-color, border-color, color, fill, stroke, opacity, box-shadow,
    transform;
  transition-duration: 300ms;
  color: white;
  font-weight: 600;
  display: flex;
  justify-content: center;
  align-items: center;
  height: 7rem;
  border-radius: 0.5rem;
  border-width: 1px;
  border-color: transparent;
}

.gifpicker_container div div .grid .grid_images:hover {
  border-color: var(--gif-picker-border-blue);
  border-style: solid;
}

.gifpicker_container div div .grid .grid_images .searchterm {
  position: absolute;
  top: 0;
  left: 0;
  background-color: black;
  transition-property:
    background-color, border-color, color, fill, stroke, opacity, box-shadow,
    transform;
  transition-duration: 300ms;
  width: 100%;
  height: 100%;
  opacity: 0;
}

.gifpicker_container div div .grid .grid_images .searchterm:hover {
  opacity: 70%;
}
</style>
