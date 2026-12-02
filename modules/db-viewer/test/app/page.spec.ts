import { vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { defineComponent, h, Suspense } from "vue";
import DbView from "../../src/runtime/pages/db-viewer.vue";

const { fetchData } = vi.hoisted(() => ({ fetchData: vi.fn() }));
mockNuxtImport("useRequestFetch", () => () => fetchData);

afterEach(() => {
  fetchData.mockReset();
});

describe("DbView", () => {
  it("renders database values without default object stringification", async () => {
    const row = {
      text: "hello",
      number: 42,
      boolean: false,
      empty: null,
      object: { nested: "value" },
      array: [1, "two"],
    };
    fetchData.mockImplementation((url: string) =>
      Promise.resolve(
        url === "/api/db/tables"
          ? ["example"]
          : url === "/api/db/impersonation"
            ? { enabled: false, users: [] }
            : { columns: Object.keys(row), rows: [row], total: 1 },
      ),
    );
    const wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(Suspense, null, {
            default: () => h(DbView),
          }),
      }),
      {
        global: {
          stubs: {
            VDataTableServer: {
              props: ["headers", "items"],
              template:
                '<table><tbody><slot v-if="items.length" name="item" :item="items[0]" :columns="headers" /></tbody></table>',
            },
          },
        },
      },
    );
    await flushPromises();
    expect(wrapper.findAll("td").map((cell) => cell.text())).toEqual([
      "hello",
      "42",
      "false",
      "",
      '{"nested":"value"}',
      '[1,"two"]',
    ]);
    wrapper.unmount();
  });
});
