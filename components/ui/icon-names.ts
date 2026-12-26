/** Icon names allowed in the registry. Kept separate so data files stay JSX-free. */
export const ICON_NAMES = [
  "FileText", "FileOutput", "Images", "Crop", "FolderArchive", "Clapperboard",
  "AudioLines", "Briefcase", "Type", "Braces", "Table", "Calculator", "Wallet",
  "QrCode", "Palette", "ShieldCheck", "Globe", "GraduationCap", "ScanText", "Box",
  "Combine", "Scissors", "FileMinus", "ArrowDownUp", "RotateCw", "FileImage", "ImageDown", "FileType",
  "Scaling", "Shrink", "Repeat2", "FileArchive", "PackageOpen",
  "CaseUpper", "CaseLower", "Heading", "CaseSensitive", "ListX", "ArrowDownAZ", "Shuffle", "ListMinus", "Space",
  "FileCheck", "Minimize2", "Fingerprint", "Clock",
  "Replace", "CodeXml", "RemoveFormatting", "Languages", "ListOrdered",
  "Binary", "Link", "Code", "Hash", "KeyRound", "Dices", "UserRoundCheck", "UsersRound",
  "Ruler", "Grid2x2", "Beaker", "Weight", "Thermometer", "Gauge", "Wind", "Zap", "Plug", "TriangleRight", "HardDrive",
  "Percent", "TrendingUp", "Divide", "Asterisk", "SquareFunction", "Atom",
  "Tag", "Receipt", "HandCoins", "Split", "Landmark", "PiggyBank",
  "Cake", "CalendarRange", "CalendarPlus", "CalendarCheck",
  "Regex", "Diff", "FileDiff", "Coins", "Dice5", "Pipette", "SwatchBook", "Contrast", "Goal", "BriefcaseBusiness", "Fuel", "CloudDownload", "ChartColumn", "Sigma", "Scale", "Radical", "SearchCode", "ListPlus", "Megaphone", "Unlink", "Network", "Router", "Waypoints", "ListChecks", "ScanEye", "BadgeCheck", "MailX", "PhoneOff", "Radar", "Earth", "Hourglass", "Timer", "FileBraces", "Sheet", "ArrowRightLeft", "Columns3", "Columns3Cog", "ListFilter", "CopyMinus", "ArrowDownWideNarrow", "TableProperties", "Cable", "TextCursorInput", "ListTree", "Cookie", "AlarmClock", "BotOff", "Flag", "Map", "Tags", "Anchor", "Baseline", "TextQuote", "Pilcrow", "BookOpenText", "AtSign", "ExternalLink", "Phone", "FileCode", "FileBadge", "FileInput", "FileSymlink", "TableCellsMerge", "TableCellsSplit", "Heading1", "CalendarClock", "ScrollText", "FileDigit", "FileSearch", "CopyCheck", "ChartPie", "Paintbrush", "Brackets", "ServerCrash", "FileBox", "GitCompareArrows", "PackageSearch", "Package", "Archive", "PackagePlus", "FolderOpen", "Expand", "Maximize2", "ArrowLeftRight", "ArrowUpDown", "ScanSearch", "Puzzle", "Merge", "FolderPen", "RotateCwSquare", "Columns2", "Droplet", "SunMoon", "Aperture", "Grid3x3", "Sun", "SquareRoundCorner", "Frame", "FileCode2", "ImageOff", "AppWindow", "Stamp", "TypeOutline", "LayoutDashboard", "Film", "Wifi", "Contact", "Mail", "MessageSquare", "Barcode", "ImagePlus", "FilePen", "FileX", "Files", "FilePlus", "FerrisWheel", "Signature", "Lightbulb", "Circle", "Triangle", "Cog", "Wrench", "Blend", "Layers", "Proportions", "ALargeSmall", "Printer", "Move", "Pentagon", "AlignHorizontalSpaceBetween", "Eye", "Spline", "ReceiptText", "Users", "ChefHat", "CookingPot", "SearchCheck", "FileLock", "FileKey", "ShieldHalf", "ShieldBan", "Quote", "BookOpen", "Library", "ClipboardList", "Database", "Repeat", "NotebookPen", "Rotate3d", "Axis3d", "Boxes", "Table2", "PanelTop", "FolderLock", "LockOpen", "MapPinOff", "FileCog", "SquareStack", "BrainCircuit", "ListTodo", "SquareCheckBig", "CalendarCheck2", "NotebookTabs", "CalendarDays", "FileUser", "SquareKanban", "ChartGantt", "GalleryThumbnails", "FileAudio", "AudioWaveform", "Rewind", "Volume2", "VolumeX", "Radio", "Activity", "Music", "ChartSpline", "FileSpreadsheet", "EyeOff", "FileVideo", "Camera", "FlipHorizontal2", "FastForward", "Captions", "ScanQrCode", "ScanLine", "MonitorSmartphone", "Highlighter", "Presentation", "Projector", "MonitorPlay", "GalleryHorizontal",
] as const;

export type IconName = (typeof ICON_NAMES)[number];
