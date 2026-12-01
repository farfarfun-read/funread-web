import { onBeforeUnmount, onMounted, ref } from "vue";

export function useMediaQuery(query: string) {
  const matches = ref(
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );
  let mql: MediaQueryList | null = null;

  function onChange(event: MediaQueryListEvent) {
    matches.value = event.matches;
  }

  onMounted(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    mql = window.matchMedia(query);
    matches.value = mql.matches;
    mql.addEventListener("change", onChange);
  });

  onBeforeUnmount(() => {
    mql?.removeEventListener("change", onChange);
    mql = null;
  });

  return matches;
}
