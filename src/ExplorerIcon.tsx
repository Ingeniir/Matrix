import { Icon, addCollection, iconLoaded } from '@iconify/react';
import { icons } from '@iconify-json/catppuccin';
import { findFileIcon } from 'find-file-icon/catppuccin';

addCollection(icons);

type ExplorerIconProps = {
  name: string;
  isDir: boolean;
};

export default function ExplorerIcon({ name, isDir }: ExplorerIconProps) {
  const type = isDir ? 'folder' : 'file';
  const { name: candidate } = findFileIcon(name, type);
  const icon = iconLoaded(candidate) ? candidate : `catppuccin:${type}`;

  return <Icon icon={icon} className="size-4 shrink-0" aria-hidden="true" />;
}
