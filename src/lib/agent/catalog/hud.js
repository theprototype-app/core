// 2.0 D0, the one tool catalog: the hud family, one entry per action (`full` = the tool's own name).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default {
	family: 'hud',
	actions: {
		create: {
			full: 'create_hud',
			title: 'Add a HUD',
			marks: { destructive: false },
			actionBrief: 'Give the game a HUD: screens of elements (timer, score text, bar, button, image). Returns every element id: bind live values with create_flow_nodes (hudtext / hudbar / hudtimer, data.element = the id). It draws in Play, not over the editor view.',
			description: 'Give the game a HUD (2D screen overlay): screens of elements — a timer, a score text, a health bar, buttons, an image. A screen named like an existing one gets the elements added. Returns every element id: bind live values with create_flow_nodes (a hudtext / hudbar / hudtimer node with data.element = the id, e.g. counter -> hudtext; for a game value — score, clock, best, level, stars, lives, a variable, a stored or published value — use gamevalue -> hudtext with data.read and data.format: number, time, fraction, percent, stars, text). A new screen becomes the one that shows when active: true, or (unless active: false) when the HUD is new or the screen showing now is empty; otherwise the one showing stays, and the answer says so. The HUD draws in Play, not over the editor view: each screen in the answer says where it shows (shows.play / shows.editor), and an open HUD Editor turns to it. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					screens: {
						type: 'array',
						maxItems: 8,
						items: {
							type: 'object',
							properties: {
								name: { type: 'string' },
								showWhile: {
									type: 'string',
									enum: ['', 'menu', 'playing', 'paused', 'over'],
									description: 'show this screen while the game is menu / playing / paused / over ("" = only when a hudscreen node shows it)'
								},
								input: { type: 'string', enum: ['game', 'menu'], description: 'menu = the mouse is free to click this screen in Play' },
								active: { type: 'boolean', description: 'the screen that shows by default' },
								elements: {
									type: 'array',
									maxItems: 60,
									items: {
										type: 'object',
										description: 'one HUD element: kind (text, bar, image, button, timer, list, slider, toggle, dropdown, textfield, panel, crosshair, minimap, progressradial, iconrow, hotbar, keyhint …), text, anchor (top-left / top-center / top-right / middle-left / center / middle-right / bottom-left / bottom-center / bottom-right) + x / y pixel offsets from that corner or edge, w / h in pixels (text: sized to its text when left out), style {size, weight, font, color, bg, border, radius, pad, align, opacity}, plus the kind\'s own fields (bar: min, max, value, orientation; timer: duration, countDown; image: src = a library image hash; slider: min, max, value; dropdown: options; button: enabled)',
										properties: {
											kind: { type: 'string' },
											text: { type: 'string' },
											anchor: {
												type: 'string',
												enum: ['top-left', 'top-center', 'top-right', 'middle-left', 'center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right']
											},
											x: { type: 'number' },
											y: { type: 'number' },
											w: { type: 'number' },
											h: { type: 'number' },
											style: { type: 'object' }
										}
									}
								}
							}
						}
					},
					camera: { type: 'string', description: 'a camera object uuid: the HUD shows only while looking through that camera (default: the scene HUD)' }
				},
				required: ['screens']
			}
		},
		list: {
			full: 'list_hud',
			title: 'Read the HUD',
			marks: { read: true },
			description: 'Read the HUD: its screens (which one shows, showWhile), every element (id, kind, text, place, size, style) and what each element is bound to. Read this before editing a HUD a person made.',
			parameters: {
				type: 'object',
				properties: { camera: { type: 'string', description: 'a camera object uuid: the HUD shows only while looking through that camera (default: the scene HUD)' } }
			}
		},
		update: {
			full: 'edit_hud',
			title: 'Change the HUD',
			marks: { destructive: true },
			actionBrief: 'Change a HUD (list it first): updates, remove, screens; duplicate (a panel brings its rows); arrange = align / distribute / equalize.',
			description: 'Change a HUD that exists (list_hud first): updates = [{id, …any element field to change, screen?: move it to that screen}], remove = element ids (a panel takes its rows with it), screens = [{id or name, rename?, showWhile?, input?, active?, remove?: true}], duplicate = copies (a panel brings its rows), arrange = align / distribute / equalize as the HUD Editor does. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					updates: {
						type: 'array',
						maxItems: 60,
						items: {
							type: 'object',
							description: 'one HUD element: kind (text, bar, image, button, timer, list, slider, toggle, dropdown, textfield, panel, crosshair, minimap, progressradial, iconrow, hotbar, keyhint …), text, anchor (top-left / top-center / top-right / middle-left / center / middle-right / bottom-left / bottom-center / bottom-right) + x / y pixel offsets from that corner or edge, w / h in pixels, style {size, weight, font, color, bg, border, radius, pad, align, opacity}, plus the kind\'s own fields (bar: min, max, value, orientation; timer: duration, countDown; image: src = a library image hash; slider: min, max, value; dropdown: options; button: enabled)',
							properties: {
								id: { type: 'string' },
								screen: { type: 'string' },
								kind: { type: 'string' },
								text: { type: 'string' },
								anchor: {
									type: 'string',
									enum: ['top-left', 'top-center', 'top-right', 'middle-left', 'center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right']
								},
								x: { type: 'number' },
								y: { type: 'number' },
								w: { type: 'number' },
								h: { type: 'number' },
								style: { type: 'object' }
							}
						}
					},
					remove: { type: 'array', items: { type: 'string' } },
					screens: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								id: { type: 'string' },
								name: { type: 'string' },
								rename: { type: 'string' },
								remove: { type: 'boolean' },
								showWhile: {
									type: 'string',
									enum: ['', 'menu', 'playing', 'paused', 'over'],
									description: 'show this screen while the game is menu / playing / paused / over ("" = only when a hudscreen node shows it)'
								},
								input: { type: 'string', enum: ['game', 'menu'], description: 'menu = the mouse is free to click this screen in Play' },
								active: { type: 'boolean', description: 'the screen that shows by default' }
							}
						}
					},
					duplicate: {
						type: 'array',
						description: 'copies: {id, count?, dx?, dy?} pixels right / down on screen (default: just under it)',
						items: {
							type: 'object',
							properties: { id: { type: 'string' }, count: { type: 'number' }, dx: { type: 'number' }, dy: { type: 'number' } },
							required: ['id']
						}
					},
					arrange: {
						type: 'object',
						description: 'line elements of one screen up: ids (the first is equalize\'s size) and op',
						properties: {
							ids: { type: 'array', items: { type: 'string' } },
							op: {
								type: 'string',
								enum: ['align-left', 'align-hcenter', 'align-right', 'align-top', 'align-vcenter', 'align-bottom', 'distribute-h', 'distribute-v', 'equalize']
							}
						},
						required: ['ids', 'op']
					},
					camera: { type: 'string', description: 'a camera object uuid: the HUD shows only while looking through that camera (default: the scene HUD)' }
				}
			}
		},
		panel: {
			full: 'hud_panel',
			title: 'Add a HUD panel',
			marks: { destructive: false },
			description: 'A panel on the HUD: a backdrop box with a title and rows laid out top-down inside it (a settings menu with sliders and toggles, a scoreboard, a start menu with buttons). Goes on `screen` (made if missing) or the screen showing. Returns the panel id and each row id; moving or removing the panel with edit_hud moves or removes its rows. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					title: { type: 'string' },
					rows: {
						type: 'array',
						maxItems: 24,
						items: {
							type: 'object',
							description: 'one HUD element: kind (text, bar, image, button, timer, list, slider, toggle, dropdown, textfield, panel, crosshair, minimap, progressradial, iconrow, hotbar, keyhint …), text, anchor (top-left / top-center / top-right / middle-left / center / middle-right / bottom-left / bottom-center / bottom-right) + x / y pixel offsets from that corner or edge, w / h in pixels, style {size, weight, font, color, bg, border, radius, pad, align, opacity}, plus the kind\'s own fields (bar: min, max, value, orientation; timer: duration, countDown; image: src = a library image hash; slider: min, max, value; dropdown: options; button: enabled)',
							properties: {
								kind: { type: 'string' },
								text: { type: 'string' },
								anchor: {
									type: 'string',
									enum: ['top-left', 'top-center', 'top-right', 'middle-left', 'center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right']
								},
								x: { type: 'number' },
								y: { type: 'number' },
								w: { type: 'number' },
								h: { type: 'number' },
								style: { type: 'object' }
							}
						}
					},
					screen: { type: 'string', description: 'screen id or name (made when missing)' },
					anchor: {
						type: 'string',
						enum: ['top-left', 'top-center', 'top-right', 'middle-left', 'center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'],
						description: 'default center'
					},
					x: { type: 'number' },
					y: { type: 'number' },
					w: { type: 'number', description: 'default 260' },
					h: { type: 'number', description: 'default: fits the rows' },
					gap: { type: 'number' },
					pad: { type: 'number' },
					style: { type: 'object', description: 'the backdrop: bg, border, radius, opacity' },
					showWhile: {
						type: 'string',
						enum: ['', 'menu', 'playing', 'paused', 'over'],
						description: 'show this screen while the game is menu / playing / paused / over ("" = only when a hudscreen node shows it)'
					},
					input: { type: 'string', enum: ['game', 'menu'], description: 'menu = the mouse is free to click this screen in Play' },
					active: { type: 'boolean', description: 'the screen that shows by default' },
					camera: { type: 'string', description: 'a camera object uuid: the HUD shows only while looking through that camera (default: the scene HUD)' }
				},
				required: ['rows']
			}
		},
		select: {
			full: 'select_hud',
			title: 'Select HUD elements in the person\'s HUD Editor',
			marks: { destructive: false },
			actionBrief: 'The person\'s HUD Editor on a screen with elements selected (never in Play).',
			description: 'Show the person a HUD screen and select elements in THEIR HUD Editor (opened or brought forward; never in Play). It rides show\'s panel answer (the same first-use question; asked: call again with the confirmId). Changes nothing in the HUD.',
			permission: 'ask once',
			parameters: {
				type: 'object',
				properties: {
					screen: { type: 'string', description: 'screen id or name (default: the screen of the first element, else the one that shows)' },
					elements: { type: 'array', items: { type: 'string' }, description: 'element ids on that screen to select' },
					camera: { type: 'string', description: 'a camera uuid for its own HUD' },
					confirmId: { type: 'string', description: 'from a needsConfirm answer' },
					wait: { type: 'number', description: 'with confirmId: seconds to wait (at most 60)' }
				}
			}
		}
	}
};
