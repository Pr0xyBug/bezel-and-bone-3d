# Bezel & Bone — Phase 1 Cabinet & Environment GLBs Manifest

- **Staged root:** `/workspace/projects/bezel-and-bone-3d-art/models/env/`
- **Repo target root:** `assets/raw/models/env/`
- **Coordinate convention:** 1 cell = `1.0` unit, `+Y` up, `+Z` front toward camera. Base centre `y = 0` for all pieces except instanced cell parts (`env_cell_bezel`, `env_shelf_divider`) centered at `(0,0,0)`.
- **Assembly offsets (relative to cabinet root at `y = 1.20` on `env_workbench` tabletop):**
  - `env_workbench`: `(0, 0, 0)` (tabletop surface at `y = 1.20`)
  - `env_cabinet_frame` & `env_shelf_case`: `(0, 1.20, -0.45)` (shelf rows S6..S1 span `y_local = 0.20..6.20`)
  - `env_brass_lip`: `(0, 6.20, 0)` relative to cabinet (height `0.50`, emissive material `amber_emissive` for Rule-tick glow)
  - `env_board_lattice`: `(0, 6.70, 0)` relative to cabinet (7×10 grid supporting PILLAR rows)
  - `env_cell_bezel`: instanced at `(-3 + col, 6.70 + row + 0.50, 0.04)`
  - `env_shelf_shutter`: `(0, 0.20 + row, 0.16)` per locked shelf row
  - `env_ward_shutter`: `(-3 + col, 6.70, 0.14)` per warded board column
  - `env_spawn_bar`: instanced at `(-3 + col, 14.50, 0.22)`
  - `env_queue_rail`: `(0, 15.55, 0.10)` (or placed above board top rail)
  - `env_candle_clock`: `(-6.0, 1.20, 1.80)` (wick tip at `y_local = 5.90` for flame VFX)
  - `env_enemy_alcove`: `(6.45, 1.20, 0.35)` (plinth top at `y_local = 0.96`, cavity fits 1.6–2.2u statue)
  - `env_chapel_backdrop`: `(0, 0, -4.60)`

| Asset ID | Repo Target | Tris | Raw Size | MD5 | Audit (degen/nm/flip/loose) | Extensions |
|---|---|---:|---:|---|---|---|
| `env_cabinet_frame` | `assets/raw/models/env/env_cabinet_frame.glb` | 18,072 | 876 KB (897100 B) | `b8308d1c709cc8d4717f267c0bff834d` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_board_lattice` | `assets/raw/models/env/env_board_lattice.glb` | 7,228 | 575 KB (588884 B) | `8665fb33515aaf03b52baa8689c65c20` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_cell_bezel` | `assets/raw/models/env/env_cell_bezel.glb` | 224 | 20 KB (20812 B) | `4b1eda0b2092bdb16b8cd66c2daf6cae` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_brass_lip` | `assets/raw/models/env/env_brass_lip.glb` | 3,824 | 296 KB (303200 B) | `487bc7111ed0c1dee8cbf52b176af96c` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_shelf_case` | `assets/raw/models/env/env_shelf_case.glb` | 9,636 | 784 KB (802844 B) | `65635764e8b90e3399a20c27bf57d221` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_shelf_shutter` | `assets/raw/models/env/env_shelf_shutter.glb` | 1,244 | 94 KB (96576 B) | `70a16e0d71987e6c052ec400fda0b2f5` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_ward_shutter` | `assets/raw/models/env/env_ward_shutter.glb` | 1,188 | 88 KB (89604 B) | `794e1c8ee0dac8cac0d792b1b4586ffb` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_shelf_divider` | `assets/raw/models/env/env_shelf_divider.glb` | 176 | 21 KB (21304 B) | `e455a4f4faecd56523fc96f2615f3899` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_workbench` | `assets/raw/models/env/env_workbench.glb` | 10,464 | 609 KB (623272 B) | `a7632f7971c340fce8f7e29ec0625b3e` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_chapel_backdrop` | `assets/raw/models/env/env_chapel_backdrop.glb` | 16,080 | 1021 KB (1045448 B) | `749575f288d28195aaa95d0615f6420f` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_candle_clock` | `assets/raw/models/env/env_candle_clock.glb` | 2,980 | 99 KB (101048 B) | `00b4a7b242a92f2ca6f5459e9748868a` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_enemy_alcove` | `assets/raw/models/env/env_enemy_alcove.glb` | 5,348 | 295 KB (302444 B) | `c1031f62663d0b701cc5af1e1a58336c` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_queue_rail` | `assets/raw/models/env/env_queue_rail.glb` | 1,608 | 137 KB (139856 B) | `33098d27e739dcbf1b760be3a84d08aa` | 0 / 0 / 0 / 0 | EXT_texture_webp |
| `env_spawn_bar` | `assets/raw/models/env/env_spawn_bar.glb` | 488 | 44 KB (45528 B) | `2440f914ae5a1205c3e29e98c8eea362` | 0 / 0 / 0 / 0 | EXT_texture_webp |

## Previews
- `/workspace/projects/bezel-and-bone-3d-art/previews/env_assembled_hero.png` (`env_assembled_hero_share.jpg`, 268 KB)
- `/workspace/projects/bezel-and-bone-3d-art/previews/env_contact_sheet.png` (`env_contact_sheet_share.jpg`, 189 KB)
