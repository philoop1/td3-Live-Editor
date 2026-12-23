@ TD-3-n0nx0xed 30.3.0 + two read-only SysEx commands (draft, size check only)
@ Placed at 0x0800FF58 (end of rv0's image). Entered by BL from 0x0800A1EC in the
@ stock SysEx dispatcher, replacing "ldr.w r8, [pc, #0x364]" (r8 = 0x200012FC).
@ State there: r0 = command byte, r5 = source (0 = USB), r7 = &msg[7],
@   r4 = 1, r6 = 0x20000504 (needed by the exit at 0x0800A9B0), sl = 0x0800D7A7
@   (7-byte header F0 00 20 32 00 01 0A), sp = dispatcher frame (0x12C bytes, unused yet).
@ addr = lo | hi<<7 (14 bit), n = byte count, clamped to 32
@ 40 lo hi n -> 41 lo hi n' <2n' nibbles, hi first>   RAM 0x20000000 + (addr & 0x1FFF), not past 0x20002000
@ 42 lo hi n -> 43 lo hi n' <2n' nibbles, hi first>   external EEPROM 0x0000..0x3FFF (n != 0x38)
@ Replies go out on USB (like the stock 77/78 reply). Read-only: nothing is written anywhere.
hook:
    ldr.w   r8, lit_12fc
    and     r1, r0, #0xFD
    cmp     r1, #0x40
    it      ne
    bxne    lr
    mov     r1, sp
    movs    r2, #0
hdr:
    ldrb.w  r3, [sl, r2]
    strb    r3, [r1, r2]
    adds    r2, #1
    cmp     r2, #7
    bne     hdr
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
    b       nib
eep:
    mov     r0, r2
    add     r1, sp, #0xC0
    mov     r2, r3
    mov     r8, r3
    bl      0x08003AE8
    mov     r3, r8
    add     r2, sp, #0xC0
    mov     r1, sp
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
    .align 2
lit_12fc:
    .word   0x200012FC
