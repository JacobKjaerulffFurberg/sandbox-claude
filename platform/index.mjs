import * as mac from './mac.mjs';
import * as windows from './windows.mjs';

export const platform = process.platform === 'win32' ? windows : mac;
