@@ region T7E 0x0800A43A 2
    b       0x0800A3AE
@@ region RSH 0x0800800E 4
    bl      0x08009F40
@@ region RS 0x08009F40 104
rs:
    ldrb    r3, [r4, #8]
    movw    r2, #0x15F0
    movt    r2, #0x2000
    ldrb    r0, [r2, #8]
    cbz     r0, rsx
    ldr     r1, [r2, #4]
    mov.w   ip, #0x05050505
    mul     r1, r1, ip
    adds    r1, #1
    str     r1, [r2, #4]
    cmp.w   r0, r1, lsr #29
    bls     rsp
    ldrb    r0, [r5, #0x32]
    ubfx    r1, r1, #12, #16
    muls    r1, r0, r1
    lsrs    r3, r1, #16
rsp:
    ldrh    r1, [r5, #0x34]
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
    bx      lr
ps:
    rsb     r2, r5, #7
    ldrb    r1, [r4]
    lsls    r3, r1, #28
    ite     mi
    strbmi  r2, [r4, #8]
    bfipl   r1, r2, #0, #3
    strb    r1, [r4]
    b.w     0x0800A3DE
@@ region PL 0x0800A3B8 52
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
    b.w     0x08009F8C
pkx:
    adds    r6, #1
    adds    r5, #1
    cmp     r5, #8
    bne     pkl
    b.w     0x08002E48
@@ region PG 0x08002E48 40
    movs    r0, #12
    bl      0x0800E4B8
    cbz     r0, pg1
    ldrb    r1, [r4]
    orr     r1, r1, #8
    strb    r1, [r4]
pg1:
    movs    r0, #13
    bl      0x0800E4B8
    cbz     r0, pg2
    ldrb    r1, [r4]
    bic     r1, r1, #8
    strb    r1, [r4]
pg2:
    b.w     0x0800A2C4
@@ region PD 0x0800A2C4 34
    bl      0x08009706
    ldrb    r1, [r4]
    lsls    r2, r1, #28
    ite     mi
    ldrbmi  r1, [r4, #8]
    andpl   r1, r1, #7
    subs    r0, r6, r1
    ldrb    r0, [r0, #0x29]
    bl      0x08009824
    b.w     0x0800A420
@@ region PD2 0x0800A420 26
    movs    r0, #8
    bl      0x08009824
    ldrb    r1, [r4]
    lsls    r1, r1, #28
    ite     mi
    movmi   r0, #14
    movpl   r0, #12
    bl      0x08009824
    movs    r0, #1
    pop     {r4, r5, r6, pc}
