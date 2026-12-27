@ TD-3-n0nx0xed 30.3.0 "plus" patch (personal use only).
@ Each "@@ region NAME ADDR SIZE" block is assembled at ADDR and must fit SIZE bytes.
@ Cross-region calls use the fixed region start addresses (see build.py).
@
@ New SysEx commands (header F0 00 20 32 00 01 0A, then):
@   40 lo hi n         -> 41 lo hi n' <2n' nibbles hi first>   read RAM 0x20000000+(lo|hi<<7)&0x1FFF, n<=32
@   42 lo hi n         -> 43 lo hi n' <2n' nibbles hi first>   read external EEPROM addr lo|hi<<7 (0..0x3FFF), n<=32
@   44 i1 i0 v1 v0     (no reply)  track_set(current track, i, v), i<=0xFA (0xFA = length-1, v<=0xF9)
@   48 t               (no reply)  transpose now: t = 0..12 semitones (selected 0x200003CC, effective 0x20000444,
@                                  rv0 copies +0x0F/+0x54); t > 12 counts as 0
@   58                 (no reply)  CHANGED: randomize the active pattern only, keep its length and triplet flag
@   78 (pattern write, stock)      CHANGED: if it is the loaded pattern and the sequencer runs, the data goes into
@                                  the play buffer at once (stock: only at the next pattern start); the note index
@                                  0x2000042C is then recounted for the current step, so edits are heard at once
@ Start+Clear on the device: same as 58 (was: randomize all 64 patterns).
@   Clear+Start no longer also starts/stops: while the randomize flag (+0x24B = 1) skips key handling,
@   the held-key mask (+0x268) is still updated, so Start gives no "pressed" edge afterwards.
@ Chains up to 8 patterns for playback (rv0: 4). rv0 keeps its 4-pattern buffers and state (+7 first,
@   +8 count <= 4); the real chain is remembered at 0x200015F2 (first, end; unused heap) by K1..K4 and the
@   stock chain advance plays up to it (EFF). Patterns outside rv0's 4-window get their 16-byte data
@   from EEPROM into 0x200015E0 (CP) instead of the 0x20001B88 slot. Editing on the device still works
@   on the first 4 patterns of the chain.
@ Entry at hook: r0 = command byte, r7 = &msg[7], r4 = 1, r6 = 0x20000504, sl = 0x0800D7A7 (header),
@ sp = unused 0x12C dispatcher frame. Exit for handled commands: b.w 0x0800A9B0.

@@ region END 0x0800FF58 168
@ hook: replaces "ldr.w r8, [pc, #0x364]" at 0x0800A1EC (bl hook)
hook:
    ldr.w   r8, lit_12fc
    b.w     0x0800A4B8          @ stage 5c (7e: moved): ext in NH (48 -> 0x080075BC, 4A -> settings byte), else back to not48
    nop
    nop
not48:
    cmp     r0, #0x44
    beq     trk
    and     ip, r0, #0xFD
    cmp.w   ip, #0x40
    beq     rd
    bx      lr
trk:
    ldrb    r1, [r7, #1]
    ldrb    r2, [r7, #2]
    orr.w   r1, r2, r1, lsl #4
    ldrb    r2, [r7, #3]
    ldrb    r3, [r7, #4]
    orr.w   r2, r3, r2, lsl #4
@ (index/value check removed for space in stage 4b: the web app sends only i <= 0xFA, v <= 0xF9)
tset:
    ldr     r0, lit_1a44
    ldrb    r0, [r0, #6]
    bl      0x080094B4
done:
    b.w     0x0800A9B0
rd:
    mov     r1, sp
    ldr.w   r2, [sl]
    str     r2, [r1]
    ldr.w   r2, [sl, #3]
    str     r2, [r1, #3]
    adds    r3, r0, #1
    strb    r3, [r1, #7]
    ldr     r3, [r7, #1]
    str     r3, [r1, #8]
    ldrb    r2, [r7, #1]
    ldrb    r3, [r7, #2]
    orr.w   r2, r2, r3, lsl #7
    ldrb    r3, [r7, #3]
    cmp     r3, #32
    it      hi
    movhi   r3, #32
    cmp     r0, #0x42
    beq     eep
    ubfx    r2, r2, #0, #13
@ (end-of-RAM clamp removed for space in stage 4b: start + n must stay below 0x2000, else HardFault)
    add.w   r2, r2, #0x20000000
    b.w     0x080035FC
eep:
    mov     r0, r2
    add     r1, sp, #0xC0
    mov     r2, r3
    mov     r8, r3
    bl      0x08003AE8
    mov     r3, r8
    add     r2, sp, #0xC0
    mov     r1, sp
    b.w     0x080035FC
@ pcl: Program Change, last part (from pc3): count = 1; if the sequencer is stopped, load at once
@ like rv0's pattern keys do (0x0800535C: bl 0x08008440). r0 (= 8) and r3 survive for the caller.
pcl:
    strb    r1, [r3, #0xe]
    mov.w   r1, #0x20000000
    ldr.w   r1, [r1, #0x428]
    cbnz    r1, pclr
    push    {r0, r1, r3, lr}
    bl      0x08008440
    pop     {r0, r1, r3, pc}
pclr:
    bx      lr
    .align 2
lit_12fc:
    .word   0x200012FC
lit_1a44:
    .word   0x20001A44

@@ region D1 0x080035FC 60
@ tail of the read commands: r1 = reply buffer (sp), r2 = source, r3 = count
nib:
    strb    r3, [r1, #10]
    add.w   r0, r1, #11
    cbz     r3, fin
lp:
    ldrb    ip, [r2], #1
    lsr.w   lr, ip, #4
    strb    lr, [r0], #1
    and     ip, ip, #15
    strb    ip, [r0], #1
    subs    r3, #1
    bne     lp
fin:
    movs    r3, #0xF7
    strb    r3, [r0], #1
    subs    r2, r0, r1
    mov     r0, r1
    add     r1, sp, #0x50
    bl      0x08006868
    mov     r1, r0
    add     r0, sp, #0x50
    bl      0x080099C0
    b.w     0x0800A9B0

@@ region CW 0x08003638 28
@ (name kept; was the clamp wrapper) LED: chain display 0x08004200 lights keys first .. end-1 with
@ r6 = first, r1 = count. Replaces "add r1, r6; uxtb r1, r1" at 0x0800420C. For rv0's 4-chain whose
@ first pattern is the remembered one (0x200015F2), end = remembered end (0x200015F3).
led:
    add     r1, r6
    uxtb    r1, r1
    subs    r0, r1, r6
    cmp     r0, #4
    bne     ledd
    ldr     r3, lit15f2
    ldrh    r3, [r3]
    uxtb    r0, r3
    cmp     r0, r6
    bne     ledd
    lsrs    r1, r3, #8
ledd:
    bx      lr
lit15f2:
    .word   0x200015F2

@@ region VEC 0x080028D4 120
@ unused (zero) slots of the vector table; the used entries in between are kept as they are.
@ cp(r0 = slot, r1 = rv0 first +7) -> r0 = 16-byte data of that pattern: 0x20001B88 + k*16 for
@ k = slot - first < 4, else read from EEPROM 0x6000 + index*16 into 0x200015E0.
cp:
    push    {r4, lr}
    subs    r4, r0, r1
    cmp     r4, #4
    bhs     cpe
    ldr     r0, lit_b88
    add.w   r0, r0, r4, lsl #4
    pop     {r4, pc}
    nop
    nop
    .word   0x08002AAB
cpe:
    bl      0x0800E524
    add.w   r0, r0, r4, lsl #4
    movs    r1, #16
    ldr     r2, lit_tmp
    bl      0x0800E588
    ldr     r0, lit_tmp
    pop     {r4, pc}
    .word   0x08002AAB
k4:
    add.w   r8, r8, #1
    bx      lr
    nop
    .word   0x08002AAB
@ eff: at the stock chain advance 0x0800814C (r1 = 0x20000BE4): r2 = last slot, r0 = current.
@ If this is rv0's clamped 4-chain (last = first + 3) of the remembered chain (0x200015F2 first,
@ 0x200015F3 end = last + 1, written by the key helper K1..K4), play up to its last pattern.
eff:
    ldr     r2, [r1, #0xc]
    ldr     r0, [r1, #8]
    adds    r0, #3
    cmp     r0, r2
    bne     effd
    ldr     r3, lit_tmp
    ldrh    r3, [r3, #18]
    subs    r0, #3
    eors    r0, r3
    lsrs    r3, r0, #8
    lsls    r0, r0, #24
    bne     effd
    subs    r3, #1
    cmp     r3, #8
    bge     effd
    cmp     r3, r2
    it      gt
    movgt   r2, r3
effd:
    ldr     r0, [r1, #4]
    bx      lr
lit_tmp:
    .word   0x200015E0
lit_b88:
    .word   0x20001B88
@ k3: r3 = first, r8 = key distance (1..7), r1 = 0x200015F0; stores end = first + distance + 1
k3:
    add     r3, r8
    adds    r3, #1
    strb    r3, [r1, #3]
    usat    r8, #2, r8
    b       k4

@@ region SA 0x080054D0 16
@ rv0 pattern change, before bl 0x080095C4 (r7 = new slot, r4 = rv0 state)
    uxtb    r0, r7
    ldrb    r1, [r4, #7]
    bl      0x080028D4
    uxtb    r1, r7
    nop
    nop
    nop

@@ region SB 0x080054FC 16
@ same handler, before bl 0x080059D8 (decode 16-byte data into the play buffer 0x20000D54)
    uxtb    r0, r7
    ldrb    r1, [r4, #7]
    bl      0x080028D4
    movw    r1, #0x0d54
    movt    r1, #0x2000

@@ region SC 0x08004500 12
@ before bl 0x080093A8: r0 = current slot (0xBE8), r1 = first (0xBEC)
    bl      0x080028D4
    nop
    nop

@@ region SD 0x080093FC 18
@ end of 0x080093E0 (r4 = slot, r5 = rv0 state), before b.w 0x080095C4
    mov     r0, r4
    ldrb    r1, [r5, #7]
    bl      0x080028D4
    mov     r1, r4
    pop.w   {r4, r5, r6, lr}
    nop
    nop

@@ region SE 0x0800814C 4
@ stock chain advance: was "ldr r2, [r1, #0xc]; ldr r0, [r1, #4]"
    bl      0x08002910

@@ region SF 0x0800DF14 14
@ key scan: was "cmp r6,#1; beq.w 0x0800E478; ldr.w r6,[r4,#0x268]; str.w r8,[r4,#0x268]"
    cmp     r6, #1
    ldr.w   r6, [r4, #0x268]
    str.w   r8, [r4, #0x268]
    .word   0x82abf000

@@ region RF 0x08003B88 248
@ Replaces rv0's rand_fill(r0 = first pattern offset (index*16), r1 = count) in place (same entry,
@ same callers: 0x08003568 "all 64" for blank EEPROM, 0x0800FCFE). New: every pattern keeps its old
@ length (first step with low nibble 0xE) and its triplet flag (step 16 low nibble 0xD); random steps
@ never become an end marker. No LED blinking. Ends with a reload like the original.
@ 7b: random bytes from rng (shared LCG with SysTick mixing, word 0x200015F4) instead of Behringer's PRNG.
rf:
    push    {r4, r5, r6, r7, r8, sb, lr}
    sub     sp, #20
    mov     r5, r0
    mov     r6, r1
    bl      0x08002F24
    mov     r4, sp
pat:
    cbz     r6, fend
    add.w   r0, r5, #0x6000
    mov     r1, r4
    movs    r2, #16
    bl      0x0800DC92
    movs    r7, #0
fl:
    ldrb    r0, [r4, r7]
    and     r0, r0, #15
    cmp     r0, #14
    beq     fd
    adds    r7, #1
    cmp     r7, #16
    bne     fl
fd:
    ldrb    r0, [r4, #15]
    and     sb, r0, #15
    mov.w   r8, #0
gl:
    bl      rng
    and     r1, r0, #15
    cmp     r1, #12
    it      hi
    movhi   r0, #15
    cmp     r8, r7
    it      eq
    moveq   r0, #14
    cmp.w   r8, #15
    bne     gs
    cmp.w   sb, #13
    it      eq
    moveq   r0, #13
gs:
    strb.w  r0, [r4, r8]
    add.w   r8, r8, #1
    cmp.w   r8, #16
    bne     gl
    add.w   r0, r5, #0x6000
    mov     r1, r4
    movs    r2, #16
    bl      0x0800DCA8
    adds    r5, #16
    uxth    r5, r5
    subs    r6, #1
    b       pat
fend:
    bl      0x08009728
    add     sp, #20
    pop     {r4, r5, r6, r7, r8, sb, pc}
@ rnd_cur: randomize only the active pattern. Called (bl) from 0x0800DE94 (Start+Clear)
@ and 0x0800A23A (SysEx 58) instead of "all 64".
rnd_cur:
    push    {r3, lr}
    bl      0x0800E524
    movs    r1, #1
    pop     {r3, lr}
    b       rf
@ rng (7b): x = 5x + SysTick VAL (word 0x200015F4), returns r0 = x >> 16; clobbers r1, ip.
@ Also called by ph (probability) and rs (random step).
rng:
    movw    r1, #0x15F4
    movt    r1, #0x2000
    ldr     r0, [r1]
    mov.w   ip, #0xE000E000
    ldr.w   ip, [ip, #0x18]
    add.w   r0, r0, r0, lsl #2
    add     r0, ip
    str     r0, [r1]
    lsrs    r0, r0, #16
    bx      lr
    nop
    nop                         @ pad: rc at 0x08003C40 (no .align: keystone then shifts absolute b.w targets)
@ (was region RC 0x08003C50; RF and RC are one region now so that pc2 and the literal fit)
@ rc must stay at 0x08003C40 (LV), pc2 at 0x08003C6C (PC1)
@ end of the 0x78 pattern write (from LV): r1 = play buffer 0x20000D54, already copied, IRQs off.
@ note index = number of note steps (bit set in +0x34 and not in +0x36) before the current step,
@ exactly what the step code (0x08008004) would have counted itself.
rc:
    ldrh    r0, [r1, #0x34]
    ldrh    r2, [r1, #0x36]
    bics    r0, r2
    mov.w   r2, #0x20000000
    ldr.w   r1, [r2, #0x420]
    movs    r3, #1
    lsls    r3, r1
    subs    r3, #1
    ands    r0, r3
    movs    r1, #0
rc1:
    cbz     r0, rc2
    subs    r3, r0, #1
    ands    r0, r3
    adds    r1, #1
    b       rc1
rc2:
    str.w   r1, [r2, #0x42c]
    cpsie   i
    b.w     0x0800A9B0
@ pc2: Program Change, part 2 (from pc1 at 0x0800DD10): r1 = slot, r2 = program, ip = A/B.
@ Same as one pattern key in rv0's key handler: +0x19 first, +0x56 group, +0x0D A/B, +0x0E count = 1;
@ rv0 applies it like a key press (0x08004EC0 -> 0x080098C4). Continues in pc3 (0x08003568) and pcl (END).
pc2:
    ldr     r3, lit_1a44r
    strb    r1, [r3, #0x19]
    lsrs    r1, r2, #4
    strb.w  r1, [r3, #0x56]
    movs    r1, #1
    b.w     0x08003568
    .align 2                    @ only after the last absolute b.w of the region (keystone)
lit_1a44r:
    .word   0x20001A44

@@ region LV 0x0800A8D4 20
@ in the 0x78 handler, after "running: 0x20000404 = 0xFFFF" (kept, so the pattern start still reloads
@ from EEPROM as before) and at the stopped-path target 0x0800A8D6: copy the decoded pattern
@ (r8 = 0x20000EFA, 56 bytes) into the play buffer, then recount the note index (RC).
    cpsid   i
    ldr     r1, [pc, #0x120]
    movs    r0, #0x37
lv1:
    ldrb.w  r2, [r8, r0]
    strb    r2, [r1, r0]
    subs    r0, #1
    bpl     lv1
    b.w     0x08003C40          @ rc (inside region RF)

@@ region T48A 0x080075BC 24
@ 48 t: r7 = &msg[7]
t48:
    ldrb    r1, [r7, #1]
    cmp     r1, #12
    it      hi
    movhi   r1, #0
    mov.w   r2, #0x20000000
    str.w   r1, [r2, #0x3cc]
    str.w   r1, [r2, #0x444]
    b.w     0x080086A2

@@ region T48B 0x080086A2 18
    ldr     r3, [pc, #12]
    strb    r1, [r3, #0xf]
    strb.w  r1, [r3, #0x54]
    b.w     0x0800A9B0
    nop
    .word   0x20001A44

@@ region K1 0x08002A3E 14
@ Chain keys (rv0 0x08005164): two pattern keys up to 8 apart (rv0: 4). Replaces "add.w r8, r8, #1"
@ after "count - 1 = r8". Remembers first and last at 0x200015F2/3 and hands rv0 a count of at
@ most 4, so its 4-pattern buffers stay safe. Dead stock delay loop (no reference).
k1f:
    mov     r3, r7
    b       k1c
k1r:
    ldrb.w  r3, [r4, #0x5b]
k1c:
    b.w     0x080086DA

@@ region K2 0x080086DA 14
@ dead LED-mode tail (only reached from the dead branch at 0x080086A4)
    movw    r1, #0x15f0
    movt    r1, #0x2000
    strb    r3, [r1, #2]
    b.w     0x08002940

@@ region KA 0x080051EA 2
@ second key lower than the first: distance limit 3 -> 7 (first = r7)
    cmp     r3, #7

@@ region KB 0x080051FA 4
    bl      0x08002A3E

@@ region KC 0x08005304 2
@ second key higher than the first: distance limit 3 -> 7 (first = +0x5B)
    cmp     r3, #7

@@ region KD 0x08005314 4
    bl      0x08002A42

@@ region LD 0x0800420C 4
@ chain LED display: count -> end, see led (region CW)
    bl      0x08003638

@@ region PC1 0x0800DD10 32
@ Program Change receive. rv0's wrapper "generate all 64 patterns" (only reached on a blank EEPROM at
@ start, 0x0800AD12, removed) is reused. Called (bl) from the MIDI event handler 0x08006290 instead of
@ "subs r0, r0, #4; add.w ip, sp, #8" (r0 = USB-MIDI CIN, channel already checked; r3 = 0x200012FC,
@ only used for the following load). CIN 0xC = Program Change: r0 stays 8, so the table at 0x080062A0
@ ends the handler as before. Program 0..63 = group p>>4, A/B (p>>3)&1, pattern p&7; 64..127 ignored.
pc1:
    subs    r0, #4
    add.w   ip, sp, #8
    cmp     r0, #8
    bne     pcr
    ldrb.w  r2, [sp, #10]
    cmp     r2, #64
    bhs     pcr
    lsls    r1, r2, #29
    lsrs    r1, r1, #29
    ubfx    ip, r2, #3, #1
    b.w     0x08003C6C
pcr:
    bx      lr

@@ region PC3 0x08003568 8
@ rv0 stub "rand_fill(0, 64)", only called from the removed wrapper
    strb.w  ip, [r3, #0xd]
    b.w     0x0800FFE0          @ pcl (END)

@@ region PCH 0x08006290 6
    bl      0x0800A448      @ stage 5b: nh (note transpose / PC switch), then pc1
    nop

@@ region BOOT 0x0800AD12 4
@ blank EEPROM at start: no longer generate all 64 patterns (user decision 25.12.2026)
    nop.w

@@ region RUN 0x0800623A 2
    @ running: was "bne 0x080062AE" (only CC passes); now "blo": CIN 0xB-0xE pass (CC, Program Change, pressure, pitch bend)
    .hword 0xD338

@ ---- stage 5a: poly chain off. SysEx 79/7A/7B/7C answer "ok" (0x0800A3AE) and do nothing;
@ 03 20 / 03 21 fall through to the error reply. Their old code stays unreachable (reuse later
@ only after checking xrefs; literal pool 0x0800A53E-A56B and trampolines A3EC/A43A are shared).
@@ region TBB 0x0800A25C 4
    .byte 0xA9, 0xA9, 0xA9, 0xA9

@@ region P20 0x0800A28C 2
    nop

@@ region P21 0x0800A2A6 2
    nop

@ ---- stage 5b: settings byte 0x200015F1 (zero at boot, written by the web app with 44):
@ bit0 = transpose by note while running, bit1 = ignore Program Change.
@@ region RUN2 0x08006238 2
    cmp     r0, #8          @ running gate: was #0xB; now CIN 8..E pass (notes are handled in nh)

@@ region NH 0x0800A448 158
@ Called (bl) from 0x08006290 for every accepted channel message. r0 = CIN, r1/r3/r7 live (do not
@ touch on the pass-through paths), r3 = 0x200012FC, ip free (pc1 sets it).
@ r2 = MIDI port (0 USB, 1 DIN) and must survive: the realtime gate 0x08004C6C (clock/start/stop)
@ and the SysEx reply use it. 7e: saved on the stack (stages 5b-7d clobbered it, which made the
@ TD-3 ignore MIDI clock/start/stop). Rejected: straight to the dispatcher exit 0x080062AE.
nh:
    push    {r2}
    mov.w   r2, #0x20000000
    cmp     r0, #0xC
    bne     nh1
    ldrb.w  ip, [r3, #0x2F5]    @ settings byte 0x200015F1
    tst.w   ip, #2
    bne     rej
    b       go
nh1:
    cmp     r0, #8
    blo     go
    cmp     r0, #9
    bhi     go
    ldr.w   ip, [r2, #0x428]
    cmp.w   ip, #0
    bne     blk
    ldrb.w  ip, [r2, #0x364]
    cmp.w   ip, #2
    bne     go
blk:
    cmp     r0, #9
    bne     rej
    ldrb.w  ip, [r3, #0x2F5]
    tst.w   ip, #1
    beq     rej
    ldrb.w  r1, [sp, #15]       @ velocity (packet at sp+12 after the push)
    cbz     r1, rej
    ldrb.w  r1, [sp, #14]       @ note
    movs    r0, #12
    .hword  0xFBB1, 0xFCF0      @ udiv ip, r1, r0 (keystone lacks udiv)
    mls     r1, ip, r0, r1
    str.w   r1, [r2, #0x3cc]
    str.w   r1, [r2, #0x444]
    strb.w  r1, [r3, #0x757]    @ 0x20001A53
    strb.w  r1, [r3, #0x79C]    @ 0x20001A98
rej:
    pop     {r2}
    b.w     0x080062AE
go:
    pop     {r2}
    b.w     0x0800DD10
@ ext, from the SysEx hook (b.w in END): r0 = command, r7 = &command byte, r8 = 0x200012FC.
@ 4A v: settings byte 0x200015F1 = v (0..0x7F), reply like 44/48 (0x0800A9B0).
ext:
    cmp     r0, #0x48
    bne     e1
    b.w     0x080075BC
e1:
    cmp     r0, #0x4A
    bne     e2
    ldrb    r1, [r7, #1]
    strb.w  r1, [r8, #0x2F5]
    b.w     0x0800A9B0
e2:
    b.w     0x0800FF64
@ sx (7e): tail of rv0's START-with-external-clock block (moved out of 0x0800DADC to make room).
sx:
    movw    r0, #0x0368
    movt    r0, #0x2000
    str     r1, [r0]            @ r1 = 1
    movs    r1, #4
    strb.w  r1, [r8, #8]
    b.w     0x0800515E          @ rv0: ldr r0,=0x0800515F; bx r0 (function epilogue)

@ ---- stage 6a: probability page (Triplet, write mode while running) ----
@ Level byte 0x200015F0: bits 0-2 = v = 8 - k (0 = every step plays), bit 7 = page open.
@ RNG word 0x200015F4 (LCG x*0x05050505+1, top 3 bits). A dropped step acts like a rest
@ (gate off, slide 0) but still advances the note pointer, so later pitches stay in place.
@ Triplet opens/closes the page, white keys 1-8 set k, Step closes it and hands the press
@ to rv0 (n0n mod page opens). LEDs: level key + Triplet LED 8.
@@ region PB 0x08008034 4
    bl      0x0800A2EA
@@ region PKH 0x0800E636 4
    bl      0x0800A4E6
@@ region PR 0x0800A2EA 58
@ ph (7b): probability level byte 0x200015F8 (v = 8 - k, 0 = every step plays), random from rng.
ph:
    push    {lr}
    ldrb.w  r2, [r5, #0x8A4]    @ 7h: r5 = 0x20000D54 -> 0x200015F8 (6 B shorter)
    cbz     r2, php
    bl      0x08003C1E
    cmp.w   r2, r0, lsr #13
    bls     php
    str     r6, [r7]
    str.w   r8, [r4, #0x28]
    ldr     r0, [r4, #0x14]
    adds    r0, #1
    str     r0, [r4, #0x14]
    ldr     lr, [sp], #4
    b.w     0x0800809A
php:
    ldr     r0, [r4, #0x14]
    ldr     r1, [r4, #0x2c]
    pop     {pc}
@ fbx (7h): MIDI Continue, from 0x080064CA (bl). r6 = 1, fp = 0x20000428, r7 = 0x20001420.
@ Continue counts like Start for the Start key: flag 0x20001F0A = 1 (rv0's bar sync stays on).
fbx:
    str.w   r6, [fp]            @ as before: running = 1
    strb.w  r6, [r7, #0xAEA]    @ 0x20001F0A = 1
    bx      lr

@@ region FBH 0x080064CA 4
    bl      0x0800A316          @ fbx in PR
@@ region PK 0x0800A4E6 88
pk:
    push    {r4, r5, r6, lr}
    movw    r4, #0x15F0
    movt    r4, #0x2000
    movs    r0, #15
    bl      0x0800E4B8
    mov     r5, r0
    ldrb    r1, [r4]
    lsls    r2, r1, #24
    bmi     pko
    cbz     r5, pkn
    adds    r1, #0x80           @ bit 7 is 0 here (7g: 2 B shorter than orr)
    strb    r1, [r4]
    b.w     0x0800A3B8
pko:
    cbnz    r5, pkc
    movs    r0, #14
    bl      0x0800E4B8
    cbnz    r0, pkc
    b.w     0x0800A3B8
pkc:
    ldrb    r1, [r4]
    subs    r1, #0x80           @ bit 7 is 1 here (page open)
    strb    r1, [r4]
    bl      0x08009706
    ldr     r1, [r4, #8]        @ 7g: levels 0x15F8-0x15FB; any set -> Triplet LED dimmed
    cbz     r1, pkd
    movs    r1, #3              @ LED mode 3 (both masks) = dimmed, see render 0x08005ED4
pkd:
    movs    r0, #8
    bl      0x08007BAC          @ r1 = 0 -> off
    movs    r0, #1
    strb.w  r0, [r4, #0x4A3]
    cbz     r5, pkn
    pop     {r4, r5, r6, pc}
pkn:
    pop     {r4, r5, r6, lr}
    b.w     0x08005614
@@ region PL 0x0800A3B8 52
@ 6b: close rv0's mod page if open. White key -> ps (PSA/PSB) stores the level of the chosen function.
    addw    r2, r4, #0x454
    ldrb    r0, [r2, #0x10]
    subs    r0, #3
    bne     pl0
    strb    r0, [r2, #0x10]
    bl      0x08009706
pl0:
    movw    r6, #0xFE8C
    movt    r6, #0x0800
    movs    r5, #0
pkl:
    ldrb    r0, [r6, #0xE]
    bl      0x0800E4B8
    cbz     r0, pkx
    b.w     0x0800A330
pkx:
    adds    r6, #1
    adds    r5, #1
    cmp     r5, #8
    bne     pkl
    b.w     0x08002E48
@@ region PD 0x0800A2C4 34
@ (PG already cleared the keyboard LEDs and set r0 = 3 = Clear key)
@ 7d: Clear held on the page -> all three levels 0 (probability off, random step off, forward).
@ 7i draw: direction key always (key 1 forward, 2 backward, 3 random); for A#/G# also the level key.
    bl      0x0800E4E0
    cbz     r0, pdd
    movs    r0, #0
    str     r0, [r4, #8]
pdd:
    ldrb    r5, [r4]
    subs    r5, #0x80           @ bit 7 is set while the page is open -> r5 = sel (0 prob, 1 rnd, 2 dir)
    adds    r6, #0x29           @ r6 = 0x0800FEBD: LED of white key 7 - v is [r6 - v] (pop restores r6)
    bl      0x0800281C          @ pdir: direction key
    cmp     r5, #2
    beq     pde
    adds    r1, r4, r5
    ldrb    r1, [r1, #8]
    bl      0x08002824          @ pdraw: level key of the chosen function
pde:
    b       0x0800A420

@@ region T7E 0x0800A43A 2
    b       0x0800A3AE

@@ region RSH 0x0800800E 4
    bl      0x08009F40

@@ region RS 0x08009F40 104
@ rs (7c): bytes 0x200015F9 = random step level v, 0x200015FA = direction v (k = 8 - v: key 1
@ forward, 2 backward, 3 random every step, other keys forward). Position [r4+8] unchanged.
@ Random step chance per level from rstab (out of 256): key 1 100 %, 2 60, 3 40, 4 25, 5 15, 6 10, 7 5, 8 off.
@ rng leaves r1 = 0x200015F4. Decision uses random bits 8-15, the position bits 0-7 (independent).
rs:
    push    {lr}
    bl      0x08003C1E
    mov     ip, r0
    ldrb    r3, [r4, #8]
    ldrb    r0, [r1, #5]
    ldrb    r1, [r1, #6]
    cmp     r1, #5
    it      eq
    moveq   r0, #7
    cmp     r1, #6
    bne     rs1
    ldrb    r1, [r5, #0x32]
    subs    r3, r1, r3
    subs    r3, #1
    cbz     r0, rsc
    b       rs2
rs1:
    cbz     r0, rsx
rs2:
    adr     r1, rstab
    ldrb    r0, [r1, r0]
    cmp.w   r0, ip, lsr #8
    blo     rsc
    ldrb    r0, [r5, #0x32]
    uxtb    r1, ip
    muls    r1, r0, r1
    lsrs    r3, r1, #8
rsc:
    ldrh    r1, [r5, #0x34]
    ldrh    r2, [r5, #0x36]
    bics    r1, r2
    movs    r0, #1
    lsls    r0, r3
    subs    r0, #1
    ands    r1, r0
    movs    r0, #0
rsl:
    cbz     r1, rsd
    subs    r2, r1, #1
    ands    r1, r2
    adds    r0, #1
    b       rsl
rsd:
    str     r0, [r4, #0x14]
rsx:
    ldrh    r2, [r5, #0x36]
    movs    r1, #1
    pop     {pc}
    .align  2
rstab:
    .byte   0, 12, 25, 37, 63, 101, 153, 255

@@ region PG 0x08002E48 40
@ black keys on the page: F# (11) -> direction, G# (12) -> random step, A# (13) -> probability;
@ 0x15F0 bits 0-1 = chosen function (0 prob, 1 random step, 2 direction) = 13 - key.
    movs    r5, #11
pgl:
    mov     r0, r5
    bl      0x0800E4B8
    cbz     r0, pgn
    ldrb    r1, [r4]
    rsb     r2, r5, #13
    bfi     r1, r2, #0, #2
    strb    r1, [r4]
pgn:
    adds    r5, #1
    cmp     r5, #14
    bne     pgl
    bl      0x08009706
    movs    r0, #3
    b.w     0x0800A2C4
@@ region PD2 0x0800A420 26
@ Triplet LED 8 and the LED of the chosen black key: A# 12, G# 14, F# 16 = (sel + 6) * 2 (r5 = sel)
    movs    r0, #8
    bl      0x08009824
    adds    r0, r5, #6
    lsls    r0, r0, #1
    bl      0x08009824
    movs    r0, #1
    pop     {r4, r5, r6, pc}

@@ region VR 0x0800281C 16
@ 7i: in reserved Cortex-M vector slots 7-10 (never fetched, were 0, no reader).
@ pdir: r1 = direction level (0x200015FA), shown as key 1 unless backward (6) or random (5).
@ pdraw: light white key 7 - r1 (r6 = 0x0800FE94 after PL's key loop, + 0x29 in PD).
pdir:
    ldrb    r1, [r4, #10]
    cmp     r1, #5
    bhs     pdraw
    movs    r1, #7
pdraw:
    subs    r0, r6, r1
    ldrb    r0, [r0]
    b.w     0x08009824

@ ps (7b), from PL with r5 = key 0..7: level of the chosen function = 7 - k
@@ region PSA 0x0800A330 14
    rsb     r2, r5, #7
    ldrb    r1, [r4]
    and     r1, r1, #3
    b.w     0x0800722C

@@ region PSB 0x0800722C 12
    add     r1, r4
    strb    r2, [r1, #8]
    b.w     0x0800A3DE

@ ---- stage 7e: START with external MIDI clock but no MIDI Start ----
@ rv0 arms START (0x20001F08 = 1) and starts at the next "bar" of its clock counter 0x20001F04
@ (counts 0..95 per clock, reset by MIDI Start). Without a MIDI Start that bar is arbitrary.
@ Now: flag 0x20001F0A = 1 when a MIDI Start came (zeroed by rv0's init word store at +8).
@ START pressed: if no MIDI Start came (7f: or a MIDI Stop came after it), the counter is set to 0
@ -> rv0 starts on the next clock tick (and restarts at step 1 on every further press).
@ After a MIDI Start, rv0's bar sync stays as it was (7e also required "running"; 7f does not).
@@ region STK 0x0800DADC 26
@ r0 = 0x20001F00 (ldr at 0x0800DADA kept). rv0's magic check dropped (magic is set at boot by
@ 0x0800DBC6). r2 must survive (rv0's other branch saves it).
@ 7f: no running check any more. MIDI Start seen (flag, cleared by MIDI Stop) -> rv0's bar sync;
@ otherwise counter 0 -> start on the next clock tick.
    movs    r1, #1
    strb    r1, [r0, #8]        @ armed
    ldrb    r1, [r0, #10]       @ MIDI Start seen (and no MIDI Stop since)?
    cbnz    r1, stk
    str     r1, [r0, #4]        @ clock counter 0 -> start on the next clock
stk:
    movs    r1, #1
    b.w     0x0800A4D2          @ sx in NH
@ fcx (7f): MIDI Stop, from 0x08006460 (bl). r5 = 0, r7 = 0x20001420.
fcx:
    strb.w  r5, [r7, #0x48]     @ as before: start state 0
    strb.w  r5, [r7, #0xAEA]    @ 0x20001F0A: MIDI Start flag off
    bx      lr

@@ region FCH 0x08006460 4
    bl      0x0800DAEC          @ fcx in STK

@@ region FAS 0x0800DB5E 16
@ MIDI Start (from 0x080064B6 via 0x0800DB5C, r0 = 0x20001F00): counter 0 as before (rv0's magic
@ check dropped), plus flag 0x20001F0A = 1.
    movs    r1, #1
    strb    r1, [r0, #10]
    movs    r1, #0
    str     r1, [r0, #4]
    b.w     0x08006788
    nop
    nop
