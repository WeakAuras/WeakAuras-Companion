<script setup lang="ts">
import fs from "node:fs";
import path from "node:path";

import { storeToRefs } from "pinia";

import gif2tga from "@/libs/gif2tga";
import { isKlipyAvailable } from "@/libs/klipy";

import { useStopMotionStore } from "../../stores/stopmotion";

import DiscordPicker from "./DiscordPicker.vue";
import FileSelect from "./FileSelect.vue";
import UIButton from "./UIButton.vue";

const emit = defineEmits<{
  (e: "next"): void;
}>();

const stopMotionStore = useStopMotionStore();
const { gif } = storeToRefs(stopMotionStore);

async function setKlipy(url: string, title: string, slug: string) {
  try {
    // The name becomes part of the texture's file name.
    const name = title.replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").trim();
    const res = await fetch(url);
    const imageBuffer = await res.arrayBuffer();
    const buffer = Buffer.from(imageBuffer);
    const meta = await gif2tga.getMetaData(buffer);
    gif.value.meta.width = meta.width;
    gif.value.meta.height = meta.pageHeight;
    gif.value.meta.frames = meta.pages;
    gif.value.meta.name = name || slug;
    stopMotionStore.selectKlipySource(slug, buffer);
    emit("next");
  } catch (e) {
    console.log(JSON.stringify(e));
  }
}

async function update(filepath: string) {
  if (
    filepath !== "" &&
    fs.existsSync(filepath) &&
    path.parse(filepath).ext.toLowerCase() === ".gif"
  ) {
    try {
      // check for error loading metadata
      const meta = await gif2tga.getMetaData(filepath);
      gif.value.meta.width = meta.width;
      gif.value.meta.height = meta.pageHeight;
      gif.value.meta.frames = meta.pages;
      gif.value.meta.name = path.basename(filepath);
      stopMotionStore.selectLocalSource(filepath);
      emit("next");
    } catch (e) {
      console.log(JSON.stringify(e));
    }
  }
}
</script>

<template>
  <div id="StopMotionWelcome">
    <div class="mt-10 flex flex-col items-center justify-center gap-5">
      <FileSelect
        :create-directory="false"
        :open-file="true"
        :dragndrop="true"
        :filters="[{ name: 'Animation', extensions: ['gif'] }]"
        @update:path="update"
      >
        {{ $t("stopmotion.select.dropagif" /* Drop a GIF */) }}

        <i>{{ $t("stopmotion.select.or" /* or */) }}</i>

        <UIButton class="btn-ok">
          {{
            $t("stopmotion.select.computer" /* Choose one on your Computer */)
          }}
        </UIButton>
      </FileSelect>
      <div
        v-if="isKlipyAvailable"
        class="relative inline-block text-center"
      >
        <i>{{ $t("stopmotion.select.or" /* or */) }}</i>
        <DiscordPicker @gif="setKlipy">
          <UIButton class="btn-ok">
            {{ $t("stopmotion.select.klipy" /* Choose one from KLIPY */) }}
          </UIButton>
        </DiscordPicker>
      </div>
    </div>
  </div>
</template>
