; hand-written, the shapes OrcaSlicer writes: a 20 mm span between two legs.
; Layer 1 the legs, layer 2 the legs again, layer 3 the gap under the deck (only
; the supports' top is at layer 2), layer 4 the deck. Everything prints along x.
; model printing time: 1h 2m 3s; total estimated time: 1h 9m 0s
M83
G1 X0 Y0 F9000
G1 X50 Y50 E5 ; start-gcode purge line: outside any object
; CHANGE_LAYER
; Z_HEIGHT: 0.2
; LAYER_HEIGHT: 0.2
; printing object part id:0 copy 0
; start printing object, unique label id: 8
M624 AQAAAAAAAAA=
G1 X0 Y0 F9000
; FEATURE: Outer wall
; LINE_WIDTH: 0.42
G1 X0 Y4 E.1
G1 X10 Y0 F9000
G1 X10 Y4 E.1
G1 X-10 Y0 F9000
; FEATURE: Brim
G1 X-10 Y4 E.1
; stop printing object part id:0 copy 0
; printing object part supports id:1 copy 0
G1 E-.7 F1800
; WIPE_START
G1 X10.5 Y4 E-.2
; WIPE_END
; stop printing object, unique label id: 8
M625
; start printing object, unique label id: 12
M624 AQAAAAAAAAA=
G1 X5 Y0 F9000
; FEATURE: Outer wall
G1 X5 Y4 E.2
; stop printing object part supports id:1 copy 0
; stop printing object, unique label id: 12
M625
; CHANGE_LAYER
; Z_HEIGHT: 0.4
; LAYER_HEIGHT: 0.2
; printing object part id:0 copy 0
; start printing object, unique label id: 8
M624 AQAAAAAAAAA=
G2 X0 Y0 Z.6 I1 J1 F9000 ; spiral z-hop, no extrusion
; FEATURE: Outer wall
; LINE_WIDTH: 0.42
G1 X0 Y4 E.1
G1 X10 Y0 F9000
G1 X10 Y4 E.1
; stop printing object part id:0 copy 0
; printing object part supports id:1 copy 0
G1 E-.7 F1800
; WIPE_START
G1 X10.5 Y4 E-.2
; WIPE_END
; stop printing object, unique label id: 8
M625
; start printing object, unique label id: 12
M624 AQAAAAAAAAA=
G1 X5 Y0 F9000
; FEATURE: Outer wall
G1 X5 Y4 E.2
; stop printing object part supports id:1 copy 0
; stop printing object, unique label id: 12
M625
; CHANGE_LAYER
; Z_HEIGHT: 0.6
; LAYER_HEIGHT: 0.2
; printing object part id:0 copy 0
; start printing object, unique label id: 8
M624 AQAAAAAAAAA=
G1 X0 Y0 F9000
; FEATURE: Outer wall
; LINE_WIDTH: 0.42
G1 X0 Y4 E.1
G1 X10 Y0 F9000
G1 X10 Y4 E.1
; stop printing object part id:0 copy 0
; stop printing object, unique label id: 8
M625
; CHANGE_LAYER
; Z_HEIGHT: 0.8
; LAYER_HEIGHT: 0.2
; printing object part id:0 copy 0
; start printing object, unique label id: 8
M624 AQAAAAAAAAA=
G1 X0 Y2 F9000
; FEATURE: Bridge
; LINE_WIDTH: 0.4
G1 X10 Y2 E.5
; stop printing object part id:0 copy 0
; stop printing object, unique label id: 8
M625
G1 X0 Y30 F9000
G1 X20 Y30 E.5 ; end-gcode wipe: outside any object
