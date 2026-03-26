import { invoke } from '@tauri-apps/api/core';

/**
 * Ping the Tauri backend. Returns a greeting string.
 */
export const ping = (): Promise<string> => invoke<string>('ping');
