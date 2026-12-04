<!--
blockcluster - An in-browser manager for your minecraft servers.
Copyright (C) 2021 jojomatik

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published
by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
-->

<template>
  <v-app>
    <c-navigation-drawer v-model="drawer">
      <template #branding>
        <div
          class="d-flex align-center pa-3"
          :class="{ 'justify-center': rail }"
        >
          <v-chip
            variant="flat"
            theme="light"
            color="primary"
            style="height: 40px; padding: 0"
            class="rounded-pill flex-shrink-0"
          >
            <img
              alt="blockcluster Icon"
              src="/icon.svg"
              width="40"
              height="40"
            />
          </v-chip>
          <h3 v-if="!rail" class="ml-3" style="letter-spacing: 1px">
            blockcluster
          </h3>
        </div>
      </template>
      <c-navigation-item
        :label="t('gui.appbar.navigation.home.title')"
        :title="rail ? t('gui.appbar.navigation.home.title') : undefined"
        :icon="mdiHomeOutline"
        :active-icon="mdiHome"
        to="/"
      />
      <c-navigation-item
        v-if="auth.isAdmin.value"
        :label="t('gui.appbar.navigation.users.title')"
        :title="rail ? t('gui.appbar.navigation.users.title') : undefined"
        :icon="mdiAccountGroupOutline"
        :active-icon="mdiAccountGroup"
        to="/users"
      />
      <c-navigation-item
        :label="t('gui.appbar.navigation.about.title')"
        :title="rail ? t('gui.appbar.navigation.about.title') : undefined"
        :icon="mdiInformationOutline"
        :active-icon="mdiInformation"
        to="/about"
      />
      <c-navigation-item
        v-if="config.public.dbViewer"
        :label="t('gui.appbar.navigation.database.title')"
        :title="rail ? t('gui.appbar.navigation.database.title') : undefined"
        :icon="mdiDatabaseOutline"
        :active-icon="mdiDatabase"
        :to="config.public.dbViewerOptions.route"
      />
      <template #footer>
        <div class="footer px-3 text-center">
          <div>Copyright © 2021 jojomatik</div>
          <div>{{ t("gui.footer.notice.license") }}</div>
          <div>{{ t("gui.footer.notice.link_description") }}</div>
          <div>
            <v-chip
              id="gh-link"
              variant="flat"
              :href="GIT_ROOT"
              color="#24292e"
            >
              <v-icon start size="24" :icon="mdiGithub" />
              GitHub
            </v-chip>
            <GitHubVersionLink :git-root="GIT_ROOT" :version="version">
            </GitHubVersionLink>
          </div>
        </div>
      </template>
    </c-navigation-drawer>

    <v-app-bar scroll-behavior="hide" color="primary" class="text-secondary">
      <v-app-bar-nav-icon
        :icon="mdiMenu"
        color="secondary"
        @click="drawer = !drawer"
      />

      <div class="d-flex align-center ml-auto">
        <v-switch
          :model-value="dark"
          hide-details
          color="secondary"
          @update:model-value="setDark"
        >
          <template #label>
            <span style="white-space: nowrap" class="text-secondary">
              {{ t("gui.appbar.dark_mode") }}
            </span>
          </template>
        </v-switch>
        <v-select
          :items="availableLanguages"
          hide-details
          :model-value="locale"
          density="compact"
          :menu-icon="''"
          style="width: 112px"
          variant="solo"
          flat
          bg-color="primary"
          color="secondary"
          @update:model-value="setLanguage"
        >
          <template #item="{ item, props: itemProps }">
            <v-list-item v-bind="itemProps" :title="undefined">
              <div class="d-flex align-center justify-start">
                {{
                  te("gui.appbar.language_select." + item.value)
                    ? t("gui.appbar.language_select." + item.value) +
                      " (" +
                      item.value +
                      ")"
                    : item.value
                }}
              </div>
            </v-list-item>
          </template>
          <template #selection="{ item }">
            <div
              class="d-flex align-center justify-start text-secondary font-weight-medium"
            >
              <v-icon class="mr-1" color="secondary" :icon="mdiTranslate" />
              {{ item.value.toUpperCase() }}
            </div>
          </template>
        </v-select>
        <v-menu v-if="auth.user.value">
          <template #activator="{ props: menuProps }">
            <v-btn v-bind="menuProps" class="user-menu" variant="text">
              <v-icon start :icon="mdiAccountCircle" />
              {{ auth.user.value.username }}
            </v-btn>
          </template>
          <v-list>
            <v-list-item
              class="logout"
              :title="t('gui.appbar.logout')"
              @click="logout"
            />
          </v-list>
        </v-menu>
      </div>
    </v-app-bar>

    <v-main>
      <NuxtPage />
    </v-main>

    <c-snackbar-manager ref="snackbarManager" />
  </v-app>
</template>

<script setup lang="ts">
import {
  mdiAccountCircle,
  mdiAccountGroup,
  mdiAccountGroupOutline,
  mdiDatabase,
  mdiDatabaseOutline,
  mdiGithub,
  mdiHome,
  mdiHomeOutline,
  mdiInformation,
  mdiInformationOutline,
  mdiMenu,
  mdiTranslate,
} from "@mdi/js";
import GitHubVersionLink from "@/components/GitHubVersionLink.vue";
import { getVersion } from "#shared/version";
import { snackbarKey, type SnackbarMessage } from "@/composables/useSnackbar";

/**
 * The link to the GitHub repository.
 */
const GIT_ROOT = "https://github.com/jojomatik/blockcluster";

const { t, te, locale, availableLocales, setLocale } = useI18n();
const theme = useTheme();
const auth = useAuth();
const { mdAndUp } = useDisplay();

/**
 * Whether the navigation drawer is expanded (desktop) or shown (mobile).
 */
const drawer = ref(mdAndUp.value);

/**
 * Whether the navigation drawer is in rail mode (collapsed on desktop).
 */
const rail = computed(() => mdAndUp.value && !drawer.value);

const snackbarManager = ref<{
  addSnackbar: (data: SnackbarMessage) => void;
} | null>(null);
provide(snackbarKey, (data: SnackbarMessage) =>
  snackbarManager.value?.addSnackbar(data),
);

async function logout() {
  await auth.logout();
  await navigateTo("/login");
}
const config = useRuntimeConfig();
type AppLocale = typeof locale.value;

/**
 * Whether Vuetify has measured the app bar. Until then the server rendered layout reserves no space for it.
 */
const layoutReady = ref(false);

useHead({
  htmlAttrs: {
    lang: locale,
    class: computed(() => (layoutReady.value ? "layout-ready" : undefined)),
  },
});

/**
 * The current version of this software. Either a release version (e.g. `v0.1.0`) or a short commit SHA.
 */
const version = getVersion(config.public.gitRef, config.public.gitSha);

/**
 * The available languages.
 */
const availableLanguages = availableLocales;

const dark = computed(() => theme.current.value.dark);

/**
 * Loads the selected theme and language from local storage.
 */
onMounted(() => {
  void nextTick(() => (layoutReady.value = true));
  theme.change(localStorage.getItem("dark") === "true" ? "dark" : "light");
  const lang = localStorage.getItem("lang");
  if (lang && isAvailableLocale(lang)) void setLocale(lang);
});

/**
 * Applies and stores the selected theme in local storage.
 */
function setDark(value: boolean | null) {
  theme.change(value ? "dark" : "light");
  localStorage.setItem("dark", String(value === true));
}

/**
 * Applies and stores the selected language in local storage.
 */
function setLanguage(value: AppLocale) {
  void setLocale(value);
  localStorage.setItem("lang", value);
}

function isAvailableLocale(value: string): value is AppLocale {
  return availableLocales.some((availableLocale) => availableLocale === value);
}
</script>

<style lang="scss">
// The app bar height is only known after mounting, so reserve its default height in the server rendered page.
html:not(.layout-ready) .v-main {
  padding-top: 64px;
}
</style>

<style lang="scss" scoped>
.footer {
  font-size: 12px;
  white-space: normal;
}

#gh-link {
  margin: 0 4px;
  vertical-align: middle;
}
</style>
