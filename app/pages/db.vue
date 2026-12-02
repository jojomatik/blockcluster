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
    <v-alert v-if="loadError" class="mb-4" type="error">
      {{ loadError.message }}
    </v-alert>
    <v-card>
      <v-card-title>{{ t("gui.views.database.title") }}</v-card-title>
      <v-card-text>
        <v-select
          v-if="isAdmin"
          v-model="impersonate"
          :items="userItems"
          :label="t('gui.views.database.impersonate')"
          :hint="t('gui.views.database.impersonate_hint')"
          persistent-hint
          clearable
          density="compact"
          class="mb-4"
          style="max-width: 400px"
          @update:model-value="resetView"
        />
        <v-select
          v-model="table"
          :items="tables ?? []"
          :label="t('gui.views.database.table')"
          density="compact"
          style="max-width: 400px"
          @update:model-value="resetView"
        />
        <v-data-table-server
          v-model:page="page"
          v-model:items-per-page="itemsPerPage"
          v-model:sort-by="sortBy"
          :headers="headers"
          :items="rows"
          :items-length="total"
          :items-per-page-options="[10, 25, 50, 100]"
          :loading="loading"
          :no-data-text="t('gui.views.database.empty')"
          must-sort
          density="compact"
        >
          <template #item="{ item, columns: itemColumns }">
            <tr>
              <td v-for="column in itemColumns" :key="column.key ?? ''">
                {{ formatValue(item[column.key ?? ""]) }}
              </td>
            </tr>
          </template>
        </v-data-table-server>
      </v-card-text>
    </v-card>
  </v-container>
</template>

<script setup lang="ts">
interface TablePage {
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
}

/**
 * A read-only viewer for the tables of the configuration database.
 */
const { t } = useI18n();
const requestFetch = useRequestFetch();

useHead({ title: "Database" });

const { data: tables, error: tablesError } = await useAsyncData(
  "db-tables",
  () => requestFetch<string[]>("/api/db/tables"),
);

const { isAdmin } = useAuth();
const { data: users } = useAsyncData("db-users", () =>
  isAdmin.value
    ? requestFetch<{ id: string; username: string; role: string }[]>(
        "/api/users",
      )
    : Promise.resolve([]),
);
const userItems = computed(() =>
  (Array.isArray(users.value) ? users.value : []).map((user) => ({
    title: `${user.username} (${user.role})`,
    value: user.id,
  })),
);
const impersonate = ref<string | null>(null);

const table = ref<string | undefined>(tables.value?.[0]);
const page = ref(1);
const itemsPerPage = ref(25);
const sortBy = ref<{ key: string; order?: "asc" | "desc" }[]>([]);
const {
  data: result,
  status,
  error: pageError,
} = await useAsyncData(
  "db-table-page",
  async () => {
    if (!table.value) return undefined;
    const sort = sortBy.value[0];
    return await requestFetch<TablePage>(
      `/api/db/${encodeURIComponent(table.value)}`,
      {
        query: {
          page: page.value,
          itemsPerPage: itemsPerPage.value,
          sortBy: sort?.key,
          sortOrder: sort?.order,
          impersonate: impersonate.value ?? undefined,
        },
      },
    );
  },
  { watch: [table, impersonate, page, itemsPerPage, sortBy], deep: true },
);

const rows = computed(() => result.value?.rows ?? []);
const total = computed(() => result.value?.total ?? 0);
const loading = computed(() => status.value === "pending");
const loadError = computed(() => tablesError.value ?? pageError.value);
const headers = computed(() =>
  (result.value?.columns ?? []).map((column) => ({
    title: column,
    key: column,
  })),
);

function resetView() {
  page.value = 1;
  sortBy.value = [];
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  )
    return String(value);
  return JSON.stringify(value) ?? "";
}
</script>
