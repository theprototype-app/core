<script module>
	import { mount, unmount } from 'svelte';

	// 44 L3 — AN ICON IS A STAMP. A lucide icon is three components deep (this one's dynamic
	// `<Cmp>`, the per-icon wrapper, lucide's own Icon with its spreads, derived attributes and an
	// {#each} of <svelte:element>), and an object-list row mounts four. Loading the castle on a
	// CPU x6 phone, those mounts were ~29 % of the CPU inside the long tasks — the largest share of
	// the scene-load drift from ~140 to ~250 ms since 1.25. Every instance with the same props
	// renders the same markup, so after hydration an icon is rendered by lucide ONCE per
	// (name, size, stroke, attributes) and every later instance stamps that markup: one parse, no
	// component. Exact by construction (the stamp IS lucide's output). Instances hydrated from the
	// prerendered page, and any instance given a non-primitive prop (a handler, a snippet), keep
	// the component path.
	/** @type {Map<string, string>} */
	const stamps = new Map();
	let hydrated = false;
	export function markHydrated() {
		hydrated = true;
	}
	/** @param {Record<string, any>} rest @returns {string | null} a cache key, null = not stampable */
	function restKey(rest) {
		const parts = [];
		for (const k of Object.keys(rest).sort()) {
			const v = rest[k];
			if (v !== null && v !== undefined && typeof v === 'object') return null;
			if (typeof v === 'function' || typeof v === 'symbol') return null;
			parts.push(k + '=' + String(v));
		}
		return parts.join('\u0001');
	}
	/** @param {any} Cmp @param {string} name @param {number} px @param {number} strokeWidth @param {Record<string, any>} rest
	 * @returns {string | null} */
	export function stampOf(Cmp, name, px, strokeWidth, rest) {
		if (!hydrated || typeof document === 'undefined') return null;
		const rk = restKey(rest);
		if (rk === null) return null;
		const key = name + '|' + px + '|' + strokeWidth + '|' + rk;
		let html = stamps.get(key);
		if (html === undefined) {
			const host = document.createElement('div');
			const inst = mount(Cmp, { target: host, props: { size: px, strokeWidth, 'aria-hidden': 'true', ...rest } });
			html = host.innerHTML;
			unmount(inst);
			if (stamps.size > 600) stamps.clear();
			stamps.set(key, html);
		}
		return html;
	}
</script>

<script>
	// 38 R10 — THE icon component (SPEC §7). Every icon under src/components goes through
	// here: static markup (`<Icon name="play" />`) and data-driven names alike (Explorer kind
	// icons, menu item defs, a toolbar's tool table). One map means a glyph is swapped in ONE
	// place, which is how the custom domain set lands (cloud docs/design/redesign/icons-brief.md).
	// Names are lucide kebab-case. Sizes snap to 16/20 (UI) or 24/32/48 (placeholder art) and
	// the stroke is one standard — both in $lib/ui/icons.js. tests/unit/iconLint.test.js keeps
	// components off '@lucide/svelte' and checks every literal name below exists.
	import {
		Activity,
		AlignCenterHorizontal,
		AlignCenterVertical,
		AlignEndHorizontal,
		AlignEndVertical,
		AlignHorizontalSpaceAround,
		AlignStartHorizontal,
		AlignStartVertical,
		AlignVerticalSpaceAround,
		AppWindow,
		Archive,
		Bot,
		ArrowDownToLine,
		ArrowLeft, // dock-fixes: the dock tab menu's Move left / Swap sides
		ArrowLeftRight,
		ArrowRight,
		Atom, // 38 NOTES-38 #24: Physics & effects ▸
		AudioLines,
		Bell,
		Bone,
		BookOpen,
		Bookmark,
		Box,
		BoxSelect,
		Boxes,
		Braces,
		Brush,
		Bug,
		Camera,
		Captions, // 77 C1: caption tracks / live captions
		CaseSensitive,
		Check,
		ChevronDown,
		ChevronLeft,
		ChevronRight,
		ChevronUp,
		ChevronsLeftRight,
		ChevronsRight,
		Circle,
		CircleAlert,
		CircleCheck,
		CircleDashed,
		CircleX,
		CircleHelp,
		Clapperboard,
		ClipboardCopy,
		ClipboardPaste,
		Code,
		Cog,
		Columns2,
		Columns3,
		Combine,
		Compass,
		Copy,
		Terminal,
		Crop,
		CornerLeftUp,
		Crosshair,
		Diamond,
		Download,
		Droplet,
		Droplets,
		Ellipsis,
		ExternalLink,
		Eye,
		EyeOff,
		FileCode,
		Eraser,
		FileInput,
		FilePlus,
		FileText,
		Filter,
		Flag,
		FlipHorizontal,
		FlipVertical,
		Focus,
		ScanBox,
		Folder,
		FolderDown,
		FolderInput,
		FolderOpen,
		FolderPlus,
		FolderTree,
		Gamepad2,
		Gauge,
		Ghost,
		Gift,
		GitBranchPlus,
		GitCompare,
		Glasses,
		Globe,
		Grid2x2,
		Grid3x3,
		GripVertical,
		Group,
		Hand,
		HardDrive,
		Heart,
		History,
		House,
		Image,
		ImagePlus,
		Import,
		Inbox,
		Info,
		Keyboard,
		Lasso,
		Layers,
		LayoutDashboard,
		LayoutGrid,
		LayoutTemplate,
		Link,
		Link2,
		List,
		ListTree,
		LoaderCircle,
		LocateFixed,
		Lock,
		LockOpen, // 42 I1: an unstuck panel header
		Magnet,
		Map as MapIcon,
		Maximize2,
		Minimize2,
		Menu,
		MessageSquare,
		MessageSquareWarning, // 37 R20: Report a problem
		Mic,
		MicOff,
		Minus,
		Monitor,
		Smartphone,
		Footprints,
		Mountain,
		MousePointer2,
		Move,
		Move3d,
		Music,
		Network,
		Package,
		PanelsTopLeft, // 37 R14: Layouts
		PackageOpen,
		Palette,
		PanelBottom,
		PanelLeft,
		PanelLeftClose,
		PanelLeftOpen, // showhide-v8: the pane handles' menus
		PanelRightOpen,
		MoveVertical, // showhide-v8: the sidebar handle's Move up / down
		SunDim, // showhide-v8: the sidebar handle's Dim at rest
		Fullscreen, // showhide-v8: Windows ▸ Full screen
		PanelRight,
		PanelRightClose,
		Pause,
		PenTool,
		Pencil,
		PersonStanding,
		PictureInPicture2,
		Pin,
		PinOff,
		Pipette,
		Play,
		Plus,
		Proportions,
		Puzzle,
		QrCode, // 78 PL37: the invite sheet's QR tab
		Radar,
		RectangleGoggles,
		Redo2,
		RefreshCw,
		Regex,
		Repeat,
		Rewind,
		RotateCcw,
		RotateCw,
		Save,
		Scaling,
		Scissors,
		ScrollText,
		Search,
		Settings,
		Settings2,
		Share2,
		Shrink,
		SkipBack,
		SkipForward,
		SlidersHorizontal,
		Sparkles,
		Spline,
		Ruler,
		Square,
		SquareDashed,
		SquareMousePointer,
		SquarePen,
		Star,
		StepBack,
		StepForward,
		StickyNote,
		Sticker,
		Sun,
		Tag, // 37 R4: prefab rows
		Target,
		TextQuote,
		Timer,
		ToggleLeft,
		Trash2,
		TriangleAlert,
		Type,
		Undo2,
		Ungroup,
		UnfoldVertical, // 42 I2: a sidebar's Full-height pin
		Unlink,
		Upload,
		UserLock,
		UserPlus,
		UserRound,
		Users,
		Video,
		VideoOff,
		Volume2,
		VolumeX,
		WandSparkles,
		Waypoints,
		WholeWord,
		Wifi,
		WifiOff,
		Workflow,
		Wrench,
		X,
		Zap,
		ZoomIn,
		ZoomOut,
		// 60 Q1 + Q5: Play here, reference image
		MapPin,
		ImageUp,
		// 78 F27: the starter recipes (door, guard)
		DoorOpen,
		Shield,
		// 61-nav G10: Make this an enemy
		Swords,
		// uir-people: the presence statuses (Busy / Away) and the pill's Join…
		CircleMinus,
		Clock,
		LogIn,
		// the Transfers pill's offline state (TransferLog's ICON record; found by safari-links' console listing)
		CloudOff
	} from '@lucide/svelte';
	import ToolIcon from './ToolIcon.svelte';
	import { iconSize, ICON_STROKE } from '$lib/ui/icons.js';

	// W8b: `MAP[name] ?? Box` means an unmapped name renders a SQUARE, silently — which is what
	// the toolbar's reorder controls had been drawing since they shipped, two identical boxes
	// where a direction was meant to be. Any name a menu passes has to exist here (a literal one
	// is checked by the lint test; a dev build warns about the rest).
	/** @type {Record<string, any>} */
	const MAP = {
		activity: Activity,
		'align-center-horizontal': AlignCenterHorizontal,
		'align-center-vertical': AlignCenterVertical,
		'align-end-horizontal': AlignEndHorizontal,
		'align-end-vertical': AlignEndVertical,
		'align-horizontal-space-around': AlignHorizontalSpaceAround,
		'align-start-horizontal': AlignStartHorizontal,
		'align-start-vertical': AlignStartVertical,
		'align-vertical-space-around': AlignVerticalSpaceAround,
		'app-window': AppWindow,
		archive: Archive,
		'arrow-down-to-line': ArrowDownToLine,
		'arrow-left': ArrowLeft,
		'arrow-left-right': ArrowLeftRight,
		'arrow-right': ArrowRight,
		atom: Atom,
		'audio-lines': AudioLines,
		bell: Bell,
		'door-open': DoorOpen, // 78 F27
		shield: Shield, // 78 F27
		'book-open': BookOpen,
		bone: Bone, // 57 M6: Character ▸ Skeleton…
		bookmark: Bookmark,
		box: Box,
		'box-select': BoxSelect,
		boxes: Boxes,
		braces: Braces,
		brush: Brush,
		bug: Bug,
		camera: Camera,
		captions: Captions,
		'case-sensitive': CaseSensitive,
		check: Check,
		'chevron-down': ChevronDown,
		'chevron-left': ChevronLeft,
		'chevron-right': ChevronRight,
		'chevron-up': ChevronUp,
		'chevrons-left-right': ChevronsLeftRight,
		'chevrons-right': ChevronsRight,
		circle: Circle,
		'circle-alert': CircleAlert,
		'circle-check': CircleCheck,
		'circle-minus': CircleMinus, // uir-people
		clock: Clock, // uir-people
		'log-in': LogIn, // uir-people
		'cloud-off': CloudOff,
		'circle-dashed': CircleDashed,
		'circle-x': CircleX,
		'circle-help': CircleHelp,
		clapperboard: Clapperboard,
		'clipboard-copy': ClipboardCopy,
		'clipboard-paste': ClipboardPaste,
		code: Code,
		cog: Cog,
		'columns-2': Columns2,
		'columns-3': Columns3,
		combine: Combine,
		compass: Compass,
		copy: Copy,
		bot: Bot,
		terminal: Terminal,
		crop: Crop,
		'corner-left-up': CornerLeftUp,
		crosshair: Crosshair,
		download: Download,
		droplet: Droplet,
		droplets: Droplets,
		ellipsis: Ellipsis,
		'external-link': ExternalLink,
		eye: Eye,
		'eye-off': EyeOff,
		'file-code': FileCode,
		'file-input': FileInput,
		'file-plus': FilePlus,
		'file-text': FileText,
		eraser: Eraser, // 102 M6 paint eraser
		filter: Filter,
		flag: Flag,
		'flip-horizontal': FlipHorizontal,
		'flip-vertical': FlipVertical,
		focus: Focus,
		'scan-box': ScanBox, // 102: a Gaussian splat (a captured scene)
		folder: Folder,
		'folder-down': FolderDown,
		'folder-input': FolderInput,
		'folder-open': FolderOpen,
		'folder-plus': FolderPlus,
		'folder-tree': FolderTree,
		'gamepad-2': Gamepad2,
		gauge: Gauge,
		ghost: Ghost,
		gift: Gift,
		'git-branch-plus': GitBranchPlus,
		'git-compare': GitCompare,
		glasses: Glasses,
		globe: Globe,
		'grid-2x2': Grid2x2,
		'grid-3x3': Grid3x3,
		'grip-vertical': GripVertical,
		group: Group,
		hand: Hand,
		'hard-drive': HardDrive,
		heart: Heart,
		history: History,
		house: House,
		image: Image,
		'image-plus': ImagePlus,
		import: Import,
		inbox: Inbox,
		info: Info,
		keyboard: Keyboard,
		// 102-ik: a keyframe mark (Timeline key buttons)
		keyframe: Diamond,
		lasso: Lasso,
		layers: Layers,
		'layout-dashboard': LayoutDashboard,
		'layout-grid': LayoutGrid,
		'layout-template': LayoutTemplate,
		link: Link,
		'link-2': Link2,
		list: List,
		'list-tree': ListTree,
		'loader-circle': LoaderCircle,
		'locate-fixed': LocateFixed,
		lock: Lock,
		'lock-open': LockOpen,
		magnet: Magnet,
		map: MapIcon,
		'map-pin': MapPin,
		'image-up': ImageUp,
		'maximize-2': Maximize2,
		'minimize-2': Minimize2,
		menu: Menu,
		'message-square': MessageSquare,
		'message-square-warning': MessageSquareWarning,
		mic: Mic,
		'mic-off': MicOff,
		minus: Minus,
		monitor: Monitor,
		smartphone: Smartphone,
		footprints: Footprints,
		mountain: Mountain,
		'mouse-pointer-2': MousePointer2,
		move: Move,
		'move-3d': Move3d,
		music: Music,
		network: Network,
		package: Package,
		'panels-top-left': PanelsTopLeft,
		'package-open': PackageOpen,
		palette: Palette,
		'panel-bottom': PanelBottom,
		'panel-left': PanelLeft,
		'panel-left-close': PanelLeftClose,
		'panel-left-open': PanelLeftOpen,
		'panel-right-open': PanelRightOpen,
		'move-vertical': MoveVertical,
		'sun-dim': SunDim,
		fullscreen: Fullscreen,
		'panel-right': PanelRight,
		'panel-right-close': PanelRightClose,
		pause: Pause,
		'pen-tool': PenTool,
		pencil: Pencil,
		'person-standing': PersonStanding,
		'picture-in-picture-2': PictureInPicture2,
		pin: Pin,
		'pin-off': PinOff,
		pipette: Pipette,
		play: Play,
		plus: Plus,
		proportions: Proportions,
		puzzle: Puzzle,
		'qr-code': QrCode,
		radar: Radar,
		'rectangle-goggles': RectangleGoggles,
		'redo-2': Redo2,
		'refresh-cw': RefreshCw,
		regex: Regex,
		repeat: Repeat,
		rewind: Rewind,
		'rotate-ccw': RotateCcw,
		'rotate-cw': RotateCw,
		save: Save,
		scaling: Scaling,
		scissors: Scissors,
		'scroll-text': ScrollText,
		search: Search,
		settings: Settings,
		'settings-2': Settings2,
		'share-2': Share2,
		shrink: Shrink,
		'skip-back': SkipBack,
		'skip-forward': SkipForward,
		'sliders-horizontal': SlidersHorizontal,
		sparkles: Sparkles,
		spline: Spline,
		ruler: Ruler, // 48 B2: measurement items
		square: Square,
		'square-dashed': SquareDashed,
		'square-mouse-pointer': SquareMousePointer,
		'square-pen': SquarePen,
		star: Star,
		'step-back': StepBack,
		'step-forward': StepForward,
		'sticky-note': StickyNote,
		sticker: Sticker,
		sun: Sun,
		tag: Tag,
		target: Target,
		'text-quote': TextQuote,
		timer: Timer,
		'toggle-left': ToggleLeft,
		'trash-2': Trash2,
		'triangle-alert': TriangleAlert,
		type: Type,
		'undo-2': Undo2,
		ungroup: Ungroup,
		'unfold-vertical': UnfoldVertical,
		unlink: Unlink,
		upload: Upload,
		'user-lock': UserLock,
		'user-plus': UserPlus,
		'user-round': UserRound,
		users: Users,
		video: Video,
		'video-off': VideoOff,
		'volume-2': Volume2,
		'volume-x': VolumeX,
		'wand-sparkles': WandSparkles,
		waypoints: Waypoints,
		swords: Swords,
		'whole-word': WholeWord,
		wifi: Wifi,
		'wifi-off': WifiOff,
		workflow: Workflow,
		wrench: Wrench,
		x: X,
		zap: Zap,
		'zoom-in': ZoomIn,
		'zoom-out': ZoomOut
	};

	// `snap={false}` keeps a size as given. Only for glyphs that are not UI icons: authored game
	// HUD content (HudElement) and a tick drawn INSIDE a 16px control (Checkbox). The lint test
	// holds that list.
	/** @type {{ name: string, size?: number, strokeWidth?: number, snap?: boolean } & Record<string, any>} */
	let { name, size = 16, strokeWidth = ICON_STROKE, snap = true, ...rest } = $props();
	// `tool:<name>` is the custom domain set (ToolIcon.svelte's duotone glyphs, lucide's grid)
	const tool = $derived(String(name).startsWith('tool:') ? String(name).slice(5) : null);
	const Cmp = $derived(MAP[name] ?? Box);
	const px = $derived(snap ? iconSize(size) : size);

	$effect(() => {
		if (import.meta.env.DEV && !tool && !(name in MAP)) console.warn(`Icon: no icon named "${name}" in ui/Icon.svelte's map`);
	});
	// 44 L3: decided once, at creation — an instance hydrated from the prerendered page stays a
	// component (its markup is already there); effects run after hydration, so the first one
	// opens the stamp path for every icon created from then on
	// svelte-ignore state_referenced_locally
	const stampable = !tool && typeof document !== 'undefined';
	$effect(() => markHydrated());
	const stamp = $derived(stampable ? stampOf(Cmp, String(name), px, strokeWidth, rest) : null);
</script>

{#if tool}
	<ToolIcon name={tool} size={px} {strokeWidth} class={rest.class} />
{:else if stamp}
	{@html stamp}
{:else}
	<Cmp size={px} {strokeWidth} aria-hidden="true" {...rest} />
{/if}
