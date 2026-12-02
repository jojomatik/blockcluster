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
  <v-container fluid>
    <v-alert v-if="error" type="error" class="mb-4" closable>
      {{ error }}
    </v-alert>
    <v-card class="mb-4">
      <v-card-title>{{ t("gui.views.users.create.title") }}</v-card-title>
      <v-card-text>
        <v-form class="d-flex flex-wrap ga-2" @submit.prevent="create">
          <v-text-field
            v-model="newUsername"
            :label="t('gui.views.auth.username')"
            hide-details
          />
          <v-text-field
            v-model="newPassword"
            :label="t('gui.views.auth.password')"
            type="password"
            autocomplete="new-password"
            hide-details
          />
          <v-select
            v-model="newRole"
            :items="globalRoles"
            :label="t('gui.views.users.role')"
            hide-details
          />
          <v-btn type="submit" color="secondary" variant="elevated">
            {{ t("gui.views.users.create.submit") }}
          </v-btn>
        </v-form>
      </v-card-text>
    </v-card>

    <v-card>
      <v-card-title>{{ t("gui.views.users.title") }}</v-card-title>
      <v-table>
        <thead>
          <tr>
            <th scope="col">{{ t("gui.views.auth.username") }}</th>
            <th scope="col">{{ t("gui.views.users.role") }}</th>
            <th scope="col">{{ t("gui.views.users.actions") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in users" :key="entry.id" class="user-row">
            <td>{{ entry.username }}</td>
            <td>
              <v-select
                :model-value="entry.role"
                :items="globalRoles"
                :disabled="entry.id === auth.user.value?.id"
                density="compact"
                hide-details
                @update:model-value="(role) => changeRole(entry, role)"
              />
            </td>
            <td>
              <v-btn
                v-if="entry.role !== 'admin'"
                variant="text"
                @click="openRoles(entry)"
              >
                {{ t("gui.views.users.server_roles.edit") }}
              </v-btn>
              <v-btn variant="text" @click="openPassword(entry)">
                {{ t("gui.views.users.reset_password.action") }}
              </v-btn>
              <v-btn
                variant="text"
                color="error"
                :disabled="entry.id === auth.user.value?.id"
                @click="remove(entry)"
              >
                {{ t("gui.views.users.delete") }}
              </v-btn>
            </td>
          </tr>
        </tbody>
      </v-table>
    </v-card>

    <v-dialog v-model="rolesDialog" max-width="500">
      <v-card v-if="selected">
        <v-card-title>
          {{
            t("gui.views.users.server_roles.title", { user: selected.username })
          }}
        </v-card-title>
        <v-card-text>
          <v-select
            v-for="name in serverNames"
            :key="name"
            v-model="roleDraft[name]"
            :items="serverRoleItems"
            :label="name"
            clearable
            hide-details
            class="mb-2"
          />
        </v-card-text>
        <v-card-actions>
          <v-btn @click="rolesDialog = false">
            {{ t("gui.views.users.cancel") }}
          </v-btn>
          <v-btn color="secondary" variant="elevated" @click="saveRoles">
            {{ t("gui.views.users.save") }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="passwordDialog" max-width="400">
      <v-card v-if="selected">
        <v-card-title>
          {{
            t("gui.views.users.reset_password.title", {
              user: selected.username,
            })
          }}
        </v-card-title>
        <v-card-text>
          <v-text-field
            v-model="passwordDraft"
            :label="t('gui.views.auth.password')"
            type="password"
            autocomplete="new-password"
          />
        </v-card-text>
        <v-card-actions>
          <v-btn @click="passwordDialog = false">
            {{ t("gui.views.users.cancel") }}
          </v-btn>
          <v-btn color="secondary" variant="elevated" @click="savePassword">
            {{ t("gui.views.users.save") }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-container>
</template>

<script setup lang="ts">
import type { AuthUser, GlobalRole, ServerRole } from "#shared/components/auth";
import { globalRoles, serverRoles } from "#shared/components/auth";

const { t } = useI18n();
const auth = useAuth();
useHead({ title: "Users" });

const serverRoleItems = [...serverRoles];

const { data, refresh } = await useAsyncData("users", () =>
  useRequestFetch()<AuthUser[]>("/api/users"),
);
const { data: servers } = await useAsyncData("users-servers", () =>
  useRequestFetch()<{ _name: string }[]>("/api/servers"),
);

const users = computed(() => data.value ?? []);
const serverNames = computed(() => (servers.value ?? []).map((s) => s._name));

const error = ref("");
const newUsername = ref("");
const newPassword = ref("");
const newRole = ref<GlobalRole>("user");

const selected = ref<AuthUser | null>(null);
const rolesDialog = ref(false);
const roleDraft = ref<Record<string, ServerRole | null>>({});
const passwordDialog = ref(false);
const passwordDraft = ref("");

/**
 * Runs an API call, shows a failure and reloads the user list.
 */
async function run(action: () => Promise<unknown>) {
  error.value = "";
  try {
    await action();
  } catch (e) {
    const message = (e as { data?: { statusMessage?: string } }).data
      ?.statusMessage;
    error.value = message ?? t("gui.views.users.error");
  }
  await refresh();
}

function create() {
  return run(async () => {
    await $fetch("/api/users", {
      method: "POST",
      body: {
        username: newUsername.value,
        password: newPassword.value,
        role: newRole.value,
      },
    });
    newUsername.value = "";
    newPassword.value = "";
  });
}

function changeRole(entry: AuthUser, role: GlobalRole) {
  return run(() =>
    $fetch(`/api/users/${encodeURIComponent(entry.id)}`, {
      method: "PATCH",
      body: { role },
    }),
  );
}

function remove(entry: AuthUser) {
  return run(() =>
    $fetch(`/api/users/${encodeURIComponent(entry.id)}`, {
      method: "DELETE",
    }),
  );
}

function openRoles(entry: AuthUser) {
  selected.value = entry;
  roleDraft.value = { ...entry.serverRoles };
  rolesDialog.value = true;
}

function saveRoles() {
  const entry = selected.value;
  if (!entry) return;
  const roles = Object.fromEntries(
    Object.entries(roleDraft.value).filter(([, role]) => role),
  );
  rolesDialog.value = false;
  return run(() =>
    $fetch(`/api/users/${encodeURIComponent(entry.id)}/server-roles`, {
      method: "PUT",
      body: { roles },
    }),
  );
}

function openPassword(entry: AuthUser) {
  selected.value = entry;
  passwordDraft.value = "";
  passwordDialog.value = true;
}

function savePassword() {
  const entry = selected.value;
  if (!entry) return;
  passwordDialog.value = false;
  return run(() =>
    $fetch(`/api/users/${encodeURIComponent(entry.id)}`, {
      method: "PATCH",
      body: { password: passwordDraft.value },
    }),
  );
}
</script>
