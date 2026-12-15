export const mac = navigator.platform.startsWith('Mac');
const windows = navigator.platform.startsWith('Win');

export const fileManager = mac ? 'Finder' : windows ? '文件资源管理器' : '文件管理器';
export const credentials = mac ? '系统钥匙串' : windows ? 'Windows 凭据管理器' : '系统密钥环';

export function shortcut(key: string, shift = false) {
  return mac ? `⌘${shift ? '⇧' : ''}${key}` : `Ctrl+${shift ? 'Shift+' : ''}${key}`;
}
