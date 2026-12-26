@@ region PB 0x08008034 4
    bl      0x0800A2EA
@@ region PKH 0x0800E636 4
    bl      0x0800A4E6
@@ region PR 0x0800A2EA 58
ph:
    movw    r3, #0x15F0
    movt    r3, #0x2000
    ldrb    r2, [r3]
    ands    r2, r2, #7
    beq     php
    ldr     r0, [r3, #4]
    mov.w   r1, #0x05050505
    muls    r0, r1, r0
    adds    r0, #1
    str     r0, [r3, #4]
    lsrs    r0, r0, #29
    cmp     r0, r2
    bhs     php
    str     r6, [r7]
    str.w   r8, [r4, #0x28]
    ldr     r0, [r4, #0x14]
    adds    r0, #1
    str     r0, [r4, #0x14]
    b.w     0x0800809A
php:
    ldr     r0, [r4, #0x14]
    ldr     r1, [r4, #0x2c]
    bx      lr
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
    orr     r1, r1, #0x80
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
    and     r1, r1, #0x7F
    strb    r1, [r4]
    bl      0x080098A4
    movs    r0, #8
    bl      0x080095E8
    movs    r0, #1
    strb.w  r0, [r4, #0x4A3]
    cbz     r5, pkn
    pop     {r4, r5, r6, pc}
pkn:
    pop     {r4, r5, r6, lr}
    b.w     0x08005614
@@ region PL 0x0800A3B8 52
    movw    r6, #0xFE8C
    movt    r6, #0x0800
    movs    r5, #0
pkl:
    ldrb    r0, [r6, #0xE]
    bl      0x0800E4B8
    cbz     r0, pkx
    rsb     r1, r5, #0x87
    strb    r1, [r4]
pkx:
    adds    r6, #1
    adds    r5, #1
    cmp     r5, #8
    bne     pkl
    b.w     0x0800A2C4
@@ region PD 0x0800A2C4 34
    bl      0x080098A4
    ldrb    r1, [r4]
    and     r1, r1, #7
    subs    r0, r6, r1
    ldrb    r0, [r0, #0x29]
    bl      0x08009824
    movs    r0, #8
    bl      0x08009824
    movs    r0, #1
    pop     {r4, r5, r6, pc}
