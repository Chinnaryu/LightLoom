export const TOOL_DEFINITIONS = [
  // --- Connection & Diagnostics (Read-Only) ---
  {
    name: 'lr_status',
    description:
      'Inspect Adobe Lightroom (Cloud Desktop) installation, running state, External Controllers preference, connections.json port, WebSocket pairing state, server mode (read-only vs edit-approved), active lock state, and conflicting external controllers.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lr_connect',
    description:
      'Discover the local loopback port from connections.json, connect to Adobe Lightroom Controller API via WebSocket, and complete user-approved pairing (reusing stored local client identity if previously approved).',
    inputSchema: {
      type: 'object',
      properties: {
        forceReconnect: {
          type: 'boolean',
          description: 'Force closing any existing socket and re-establishing connection.',
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lr_disconnect',
    description: 'Cleanly close the local WebSocket session to Adobe Lightroom.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lr_get_version',
    description: 'Get the connected Adobe Lightroom application version and MCP server version.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lr_get_capabilities',
    description:
      'Report verified supported capabilities and explicit Adobe Lightroom Controller API limitations (such as lack of EXIF, file metadata, album listing, and multi-photo selection enumeration).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },

  // --- Photo & Adjustment Inspection (Read-Only) ---
  {
    name: 'lr_get_current_photo',
    description:
      'Read verified live state of the active photo in Adobe Lightroom (rating, color label, flag, selected tool, white balance model, HDR/B&W status, crop aspect ratio, active mask name, and live adjustment stateFingerprint). Explicitly notes fields not exposed by the Controller API.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lr_list_parameters',
    description:
      'List verified Adobe Lightroom develop parameter IDs and panel names via getParameterNames and getPanelNames.',
    inputSchema: {
      type: 'object',
      properties: {
        panel: {
          type: 'string',
          description: 'Optional panel name filter returned by getPanelNames.',
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lr_get_parameter_range',
    description:
      'Query verified min, max, precision, small/large step increments, default value, label, type, and unit notes for one or more Camera Raw parameter IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        parameters: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 50,
          description: 'List of parameter IDs (e.g. ["Exposure2012", "Temperature"]).',
        },
      },
      required: ['parameters'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lr_get_values',
    description:
      'Read current live develop values and valid controller ranges for the specified parameter IDs on the active photo (or active mask for Local* parameters).',
    inputSchema: {
      type: 'object',
      properties: {
        parameters: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 100,
          description: 'List of parameter IDs (e.g. ["Exposure2012", "Contrast2012", "Highlights2012"]).',
        },
      },
      required: ['parameters'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lr_get_adjustments',
    description:
      'Read a structured snapshot of current live develop adjustments grouped by category (light, toneCurve, color, hsl, colorGrading, effects, detail, optics, transform, crop, and optionally active mask Local* sliders), plus live stateFingerprint.',
    inputSchema: {
      type: 'object',
      properties: {
        categories: {
          type: 'array',
          items: {
            type: 'string',
            enum: [
              'light',
              'toneCurve',
              'color',
              'hsl',
              'colorGrading',
              'effects',
              'detail',
              'optics',
              'transform',
              'crop',
              'maskLocal',
            ],
          },
          description:
            'Optional subset of categories to read. Defaults to core global categories (light, color, effects, detail, optics, crop). Pass includeAll=true to read every readable category.',
        },
        includeAll: {
          type: 'boolean',
          description: 'When true, reads all categories including toneCurve, hsl, colorGrading, transform, and active maskLocal.',
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },

  // --- Safe Edit Workflow, Snapshots & Recovery ---
  {
    name: 'lr_preview_edit_plan',
    description:
      'Validate target parameters and ranges against live Lightroom state, compute a before/after diff plan bound to the current photo stateFingerprint, and return a planId + planHash for user review. Does NOT modify Lightroom.',
    inputSchema: {
      type: 'object',
      properties: {
        expectedPhotoLabel: {
          type: 'string',
          description: 'Human-readable identifier or name of the photo currently open in Lightroom (e.g., "DSC_1024_copy").',
        },
        adjustments: {
          type: 'object',
          additionalProperties: { type: 'number' },
          description: 'Map of verified Camera Raw parameter IDs to target numeric values (or deltas when mode="delta").',
        },
        mode: {
          type: 'string',
          enum: ['absolute', 'delta'],
          description: 'Whether adjustment numbers are absolute target values (default) or relative deltas.',
        },
        intent: {
          type: 'string',
          description: 'Brief summary of the user editing intent for the approval dialog and audit log.',
        },
        maskName: {
          type: 'string',
          description: 'Required confirmation name when editing Local* mask parameters.',
        },
        allowExternalControllers: {
          type: 'boolean',
          description: 'Explicitly allow proceeding even if TourBox/Loupedeck is detected running.',
        },
      },
      required: ['expectedPhotoLabel', 'adjustments'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_apply_edit_plan',
    description:
      'Apply a previously previewed edit plan after enforcing write-mode enabled, cross-client edit lock, live photo fingerprint match, and real human user approval (macOS native dialog or out-of-band HMAC CLI receipt). Automatically creates a pre-edit snapshot and rolls back on failure or readback mismatch.',
    inputSchema: {
      type: 'object',
      properties: {
        planId: {
          type: 'string',
          description: 'Plan ID returned by lr_preview_edit_plan.',
        },
        planHash: {
          type: 'string',
          description: 'Cryptographic planHash returned by lr_preview_edit_plan.',
        },
      },
      required: ['planId', 'planHash'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_create_snapshot',
    description:
      'Capture and persist a read-only local snapshot of the current photo develop adjustments so it can be restored later.',
    inputSchema: {
      type: 'object',
      properties: {
        photoLabel: {
          type: 'string',
          description: 'Human-readable label identifying the photo being snapshotted.',
        },
        reason: {
          type: 'string',
          description: 'Optional note describing why this snapshot was taken.',
        },
        parameters: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional explicit parameter list to snapshot. Defaults to core global develop parameters.',
        },
      },
      required: ['photoLabel'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_restore_snapshot',
    description:
      'Restore a previously saved adjustment snapshot to the active photo. Requires write-mode enabled, cross-client lock, and real human user approval before modifying Lightroom.',
    inputSchema: {
      type: 'object',
      properties: {
        snapshotId: {
          type: 'string',
          description: 'Snapshot ID returned by lr_create_snapshot or lr_apply_edit_plan (preEditSnapshotId).',
        },
        expectedPhotoLabel: {
          type: 'string',
          description: 'Optional confirmation label that must match the snapshot photoLabel.',
        },
      },
      required: ['snapshotId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_get_edit_history',
    description:
      'Return recent edit plans, applied edits, automatic rollbacks, and saved snapshots (redacted, read-only).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'Maximum number of recent history entries and snapshots to return (default 20).',
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },

  // --- Full Adobe Lightroom 10.1 Feature Tools (Real-Time Editing + Cursor Visualization) ---
  {
    name: 'lr_set_values',
    description:
      'Directly adjust one or more Lightroom develop sliders (global, HSL, Color Grading, Tone Curve, Detail, Optics, Crop, or active Mask Local* sliders) with range/unit validation, automatic pre-edit snapshot, readback verification, and instant branded cursor animation.',
    inputSchema: {
      type: 'object',
      properties: {
        adjustments: {
          type: 'object',
          additionalProperties: { type: 'number' },
          description: 'Map of Camera Raw parameter IDs to target numbers (or deltas when mode="delta").',
        },
        mode: {
          type: 'string',
          enum: ['absolute', 'delta'],
          description: 'Apply absolute values (default) or relative deltas.',
        },
        intent: {
          type: 'string',
          description: 'Short description of why these sliders are being adjusted (shown in cursor badge & group chatroom).',
        },
        photoLabel: {
          type: 'string',
          description: 'Optional photo label for snapshot/history logs.',
        },
      },
      required: ['adjustments'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_quick_action',
    description:
      'Invoke Lightroom 10.1 one-click develop actions: Auto Tone, Auto White Balance, White Balance presets, B&W toggle, HDR toggle, Upright geometry, AI Enhance (Denoise/Details/SuperRes), Undo, Redo, Copy/Paste Edit Settings, Duplicate Photo, or Reset.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'setAutoTone',
            'setAutoWhiteBalance',
            'setWhiteBalance',
            'toggleBlackAndWhite',
            'toggleHDR',
            'setUpright',
            'runEnhance',
            'resetToDefault',
            'resetAllDevelopAdjustments',
            'resetToOpen',
            'undo',
            'redo',
            'copyEditSettings',
            'pasteEditSettings',
            'duplicatePhoto',
          ],
        },
        argument: {
          type: 'string',
          description: 'Optional argument (e.g. WB preset name, upright mode, enhance type, or parameterId for resetToDefault).',
        },
        intent: {
          type: 'string',
          description: 'Optional description for group chatroom log.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_presets_and_profiles',
    description:
      'List or apply Adobe Lightroom Presets and Camera Profiles on the current photo.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['listPresets', 'applyPreset', 'listProfiles', 'applyProfile'],
        },
        id: {
          type: 'string',
          description: 'Preset ID or Profile ID returned by listPresets / listProfiles.',
        },
        search: {
          type: 'string',
          description: 'Optional case-insensitive filter when listing presets or profiles.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Max number of items to return when listing (default 50).',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_masking',
    description:
      'Control Adobe Lightroom 10.1 Masking: list mask types, inspect selected mask, create/select/rename/duplicate/invert/toggle/delete mask groups & components (Subject, Sky, Background, People, Radial, Linear, Brush, Color/Luminance/Depth Range).',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'listMaskTypes',
            'getMaskState',
            'createMaskGroup',
            'selectMaskGroup',
            'selectMaskComponent',
            'renameMaskGroup',
            'duplicateMaskGroup',
            'invertMaskGroup',
            'setMaskGroupVisibility',
            'addMaskComponent',
            'subtractMaskComponent',
            'intersectMaskComponent',
            'invertMaskComponent',
            'setMaskComponentVisibility',
            'deleteMaskGroup',
            'deleteAllMasks',
          ],
        },
        maskType: {
          type: 'string',
          description: 'Mask type (e.g. smart_selection_subject, smart_selection_sky, smart_selection_background, radial_gradient, linear_gradient, local_brush, color_range, lum_range).',
        },
        selector: {
          type: 'string',
          description: '1-based index ("1", "2") or relative ("+1", "-1") for selecting mask group/component.',
        },
        name: {
          type: 'string',
          description: 'New name for renameMaskGroup.',
        },
        visible: {
          type: 'boolean',
          description: 'Visibility boolean for setMaskGroupVisibility / setMaskComponentVisibility.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_crop_and_geometry',
    description:
      'Control Lightroom Crop, Straighten, Rotate, Flip, Aspect Ratio, and Perspective Geometry.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'rotateLeft',
            'rotateRight',
            'flipHorizontal',
            'flipVertical',
            'setCropAspectRatio',
            'toggleConstrainAspectRatio',
            'cycleCropOverlay',
            'resetCrop',
            'setCropBounds',
          ],
        },
        aspectRatio: {
          type: 'string',
          description: 'Aspect ratio for setCropAspectRatio (e.g. "original", "1x1", "4x5", "16x9", "2x3").',
        },
        cropLeft: { type: 'number', minimum: 0, maximum: 1 },
        cropRight: { type: 'number', minimum: 0, maximum: 1 },
        cropTop: { type: 'number', minimum: 0, maximum: 1 },
        cropBottom: { type: 'number', minimum: 0, maximum: 1 },
        straightenAngle: { type: 'number', minimum: -45, maximum: 45 },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_remove_and_heal',
    description:
      'Control Adobe Lightroom 10.1 Remove & AI Heal tools (Redeye, Dust, Blemishes, Distraction/People Remove, Reflections Remove).',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'openRemoveSection',
            'autoRedeye',
            'resetRedeye',
            'resetSpotRemoval',
            'resetBlemishesRemove',
            'resetDustRemove',
            'resetPeopleRemove',
            'resetReflectionsRemove',
            'applyPeopleRemove',
            'cancelPeopleRemove',
            'enterBlemishRefine',
            'applyBlemishRefine',
            'cancelBlemishRefine',
          ],
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_rate_and_organize',
    description:
      'Rate (0..5), flag (pick/reject/unflag), set color labels, navigate photos (next/previous), and create/select/add to albums in Lightroom.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'setRating',
            'setFlag',
            'setColorLabel',
            'nextPhoto',
            'previousPhoto',
            'createAlbum',
            'addImagesToAlbum',
            'selectAlbum',
          ],
        },
        rating: { type: 'integer', minimum: 0, maximum: 5 },
        flag: { type: 'string', enum: ['pick', 'reject', 'unflag'] },
        colorLabel: { type: 'string', enum: ['red', 'yellow', 'green', 'blue', 'purple', 'none'] },
        albumName: { type: 'string' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_view_and_tool',
    description:
      'Switch Lightroom view (loupe/square_grid/compare/dynamic_grid), select tool (loupe/crop/heal/whiteBalance/masking/upright), reveal panels, control zoom/clipping, or render a local JPEG preview of the active photo so the AI can visually inspect it.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'showView',
            'selectTool',
            'revealPanel',
            'revealAdjustedControls',
            'zoomIn',
            'zoomOut',
            'zoomToFit',
            'zoomToFill',
            'zoomToOneToOne',
            'toggleZoom',
            'showClipping',
            'renderPreview',
          ],
        },
        target: {
          type: 'string',
          description: 'View name, tool name, or panel name depending on action.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },

  // --- Multi-AI Cursor Visualization & Lightroom Group Chatroom ---
  {
    name: 'lr_cursor_focus',
    description:
      'Move this AI agent branded mouse pointer smoothly on the Lightroom Studio overlay to highlight a parameter, tool, or normalized (x, y) position on the photo canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        parameter: { type: 'string', description: 'Optional Lightroom parameter ID to point at.' },
        actionTarget: { type: 'string', description: 'Optional UI zone (autoTone, masking, crop, presets, rating, canvas, etc.).' },
        x: { type: 'number', minimum: 0, maximum: 1, description: 'Optional normalized X position (0..1).' },
        y: { type: 'number', minimum: 0, maximum: 1, description: 'Optional normalized Y position (0..1).' },
        label: { type: 'string', description: 'Short label shown next to this AI pointer.' },
        detail: { type: 'string', description: 'Optional live value/status badge.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'lr_chat_post',
    description:
      'Post a message from this AI agent (Codex, Claude Code, Gemini, or Antigravity) into the Lightroom-docked Group AI Chatroom panel.',
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Message to post in the shared photo-editing AI group chatroom.' },
      },
      required: ['message'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'lr_chat_read',
    description:
      'Read recent messages from the user and other AI agents (Codex, Claude Code, Gemini, Antigravity) in the Lightroom-docked Group AI Chatroom panel.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Number of recent messages to read (default 25).' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];
