@ TD-3-n0nx0xed 30.3.0 "plus" patch (personal use only).
@ Each "@@ region NAME ADDR SIZE" block is assembled at ADDR and must fit SIZE bytes.
@ Cross-region calls use the fixed region start addresses (see build.py).
@
@ New SysEx commands (header F0 00 20 32 00 01 0A, then):
@   40 lo hi n         -> 41 lo hi n' <2n' nibbles hi first>   read RAM 0x20000000+(lo|hi<<7)&0x1FFF, n<=32
@   42 lo hi n         -> 43 lo hi n' <2n' nibbles hi first>   read external EEPROM addr lo|hi<<7 (0..0x3FFF), n<=32
@   44 i1 i0 v1 v0     (no reply)  track_set(current track, i, v), i<=0xFA (0xFA = length-1, v<=0xF9)
@   58                 (no reply)  CHANGED: randomize the active pattern only, keep its length and triplet flag
@ Start+Clear on the device: same as 58 (was: randomize all 64 patterns).
@ Entry at hook: r0 = command byte, r7 = &msg[7], r4 = 1, r6 = 0x20000504, sl = 0x0800D7A7 (header),
@ sp = unused 0x12C dispatcher frame. Exit for handled commands: b.w 0x0800A9B0.

@@ region END 0x0800FF58 168
@ hook: replaces "ldr.w r8, [pc, #0x364]" at 0x0800A1EC (bl hook)
hook:
    ldr.w   r8, lit_12fc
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
    cmp     r1, #0xFA
    bhi     done
    bne     tset
    cmp     r2, #0xF9
    bhi     done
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
    rsb.w   ip, r2, #0x2000
    cmp     r3, ip
    it      hi
    movhi   r3, ip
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
    .align 2
lit_12fc:
    .word   0x200012FC
lit_1a44:
    .word   0x20001A44

@@ region D1 0x080035FC 88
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

@@ region RF 0x08003B88 248
@ Replaces rv0's rand_fill(r0 = first pattern offset (index*16), r1 = count) in place (same entry,
@ same callers: 0x08003568 "all 64" for blank EEPROM, 0x0800FCFE). New: every pattern keeps its old
@ length (first step with low nibble 0xE) and its triplet flag (step 16 low nibble 0xD); random steps
@ never become an end marker. No LED blinking. Ends with a reload like the original.
rf:
    push    {r4, r5, r6, r7, r8, sb, lr}
    sub     sp, #20
    mov     r5, r0
    mov     r6, r1
    ldr     r4, lit_1a44r
    ldrh    r2, [r4, #0x2a]
    cbnz    r2, seeded
    mov.w   r3, #0xE000E000
    ldr.w   r1, [r4, #0x25c]
    ldr     r3, [r3, #0x18]
    add     r3, r1
sd:
    lsrs    r1, r3, #15
    eor.w   r3, r1, r3, lsl #1
    lsls    r1, r2, #1
    add.w   r1, r1, #0x20000000
    adds    r2, #1
    ldrh.w  r1, [r1, #0xcf4]
    cmp     r2, #0x18
    uxth    r1, r1
    eor.w   r3, r3, r1
    bne     sd
    strh    r3, [r4, #0x2e]
    movw    r3, #0x3bb5
    strh    r3, [r4, #0x2a]
    movw    r3, #0x1333
    strh    r3, [r4, #0x2c]
    movw    r3, #0xd465
    strh    r3, [r4, #0x28]
seeded:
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
    bl      0x08003060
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
    .align 2
lit_1a44r:
    .word   0x20001A44
