export {};

declare global {
  interface HouseRotatorFileFilter { name: string; extensions: string[] }
  interface Window {
    houseRotator?: {
      isDesktop: true;
      openFile(opts: { filters?: HouseRotatorFileFilter[]; title?: string }): Promise<{ name: string; path: string; data: Uint8Array } | null>;
      saveFile(opts: {
        defaultName?: string;
        filters?: HouseRotatorFileFilter[];
        data: Uint8Array | string;
        path?: string;
      }): Promise<{ path: string } | null>;
      setTitle(title: string): Promise<void>;
    };
  }
}
