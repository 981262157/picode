import type { PicodeBridge } from "@picode/protocol";

declare global {
  interface Window {
    picodeBridge: PicodeBridge;
    MonacoEnvironment?: {
      getWorker: (workerId: string, label: string) => Worker;
    };
  }
}
