import {
  ArrowDownUp, AudioLines, Box, Braces, Briefcase, Calculator, Clapperboard, Combine, Crop,
  FileMinus, FileOutput, FileText, FolderArchive, Globe, GraduationCap, Images, Palette,
  QrCode, RotateCw, ScanText, Scissors, ShieldCheck, Table, Type, Wallet, type LucideIcon,
} from "lucide-react";
import type { IconName } from "./icon-names";

const ICONS: Record<IconName, LucideIcon> = {
  ArrowDownUp, AudioLines, Box, Braces, Briefcase, Calculator, Clapperboard, Combine, Crop,
  FileMinus, FileOutput, FileText, FolderArchive, Globe, GraduationCap, Images, Palette,
  QrCode, RotateCw, ScanText, Scissors, ShieldCheck, Table, Type, Wallet,
};

export function Icon({ name, className, size = 20 }: { name: IconName; className?: string; size?: number }) {
  const Cmp = ICONS[name];
  return <Cmp aria-hidden="true" focusable="false" className={className} size={size} strokeWidth={1.75} />;
}
