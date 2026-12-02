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
  <v-container class="fill-height" fluid>
    <v-row justify="center">
      <v-col cols="12" sm="8" md="4">
        <v-card>
          <v-card-title>{{ t("gui.views.setup.title") }}</v-card-title>
          <v-card-text>
            <p class="mb-4">{{ t("gui.views.setup.description") }}</p>
            <v-alert v-if="error" type="error" class="mb-4">
              {{ error }}
            </v-alert>
            <v-form @submit.prevent="submit">
              <v-text-field
                v-model="username"
                :label="t('gui.views.auth.username')"
                autocomplete="username"
                autofocus
              />
              <v-text-field
                v-model="password"
                :label="t('gui.views.auth.password')"
                type="password"
                autocomplete="new-password"
                :hint="t('gui.views.auth.password_hint')"
              />
              <v-btn
                type="submit"
                color="secondary"
                variant="elevated"
                :loading="loading"
              >
                {{ t("gui.views.setup.submit") }}
              </v-btn>
            </v-form>
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>
  </v-container>
</template>

<script setup lang="ts">
const { t } = useI18n();
const auth = useAuth();
useHead({ title: "Setup" });

const username = ref("");
const password = ref("");
const error = ref("");
const loading = ref(false);

async function submit() {
  loading.value = true;
  error.value = "";
  try {
    await auth.setup(username.value, password.value);
    await navigateTo("/");
  } catch {
    error.value = t("gui.views.setup.error");
  } finally {
    loading.value = false;
  }
}
</script>
