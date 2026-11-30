/// <reference types="vite/client" />
import type { MdlessApi } from "../../shared/api";

declare global {
  interface Window {
    mdless: MdlessApi;
  }
}
