/** 立绘只在建纹理或生成图鉴时绘制。共用 100 × 100 设计坐标，保留透明轮廓。 */
const INK = '#16142f', GOLD = '#ffbc43', LIGHT = '#fff2a0', IVORY = '#fff9df'

function brush(c: CanvasRenderingContext2D) {
  c.lineJoin = c.lineCap = 'round'
  function paint(path: Path2D, color: string, width: number, line: string) {
    if (color) {
      c.fillStyle = color
      c.fill(path)
    }
    if (width) {
      c.strokeStyle = line
      c.lineWidth = width
      c.stroke(path)
    }
  }
  const p = (color: string, d: string, width = 2.6, line = INK) => paint(new Path2D(d), color, width, line)
  const f = (color: string, d: string) => p(color, d, 0)
  const s = (color: string, d: string, width = 2) => p('', d, width, color)
  function oval(color: string, x: number, y: number, rx: number, ry: number, width = 2.6) {
    const path = new Path2D()
    path.ellipse(x, y, rx, ry, 0, 0, 2*Math.PI)
    paint(path, color, width, INK)
  }
  // 左侧装饰由画布中线翻转，手持兵器及动态姿态单独画。
  function both(draw: () => void) {
    draw()
    c.save()
    c.translate(100, 0)
    c.scale(-1, 1)
    draw()
    c.restore()
  }
  function gem(x: number, y: number, r: number, color: string) {
    c.save()
    c.translate(x, y)
    c.scale(r/6, r/6)
    p(GOLD, 'M0 -9L8 0L0 9L-8 0Z', 1.6)
    p(color, 'M0 -6L5 0L0 6L-5 0Z', 1.6)
    f('#fff', 'M0 -5L-4 0H0Z')
    c.restore()
  }
  function glare(x: number, y: number, span: number, color: string) {
    c.save()
    c.translate(x, y)
    c.scale(span/16, span/16)
    f(INK, 'M-3 -6L19 2Q1 13-3 -6')
    f(color, 'M0 -2L15 3Q2 9 0 -2')
    oval('#fff', 6, 2, 2, 1.8, 0)
    c.restore()
  }
  function paws(color: string, claws: string) {
    both(() => {
      p(color, 'M21 77Q19 81 16 86Q11 95 25 95H38Q45 95 40 83L37 78Z')
      f(claws, 'M19 92L22 86L24 92ZM26 93L29 85L31 93ZM34 92L36 86L39 92Z')
    })
  }
  return { p, f, s, oval, both, gem, glare, paws }
}
type Pen = ReturnType<typeof brush>

// 子鼠的双镰、鼠须与尾巴越过披风，缩小时仍能辨认轮廓。
function rat({p, f, s, oval, both, gem, glare, paws}: Pen) {
  s(INK, 'M53 83Q96 95 91 54Q89 44 96 41', 8)
  s('#ed86a7', 'M53 83Q96 95 91 54Q89 44 96 41', 4)
  p('#484187', 'M31 47L17 84L34 80L29 90H71L66 80L83 84L69 47Z')
  paws('#3b345d', '#f3bedd')
  both(() => {
    oval('#756bc1', 24, 28, 19, 22)
    oval('#d96b94', 24, 28, 13, 15, 2)
    f('#ffadc9', 'M12 27Q16 9 31 18Q18 17 19 34Z')
    s('#e6dbff', 'M10 23Q15 7 30 10', 3)
    oval(GOLD, 11, 41, 3.5, 4.5, 1.7)
  })
  p('#9188df', 'M50 14L58 8L57 17Q73 21 77 41L84 52L74 52L78 58L53 67H47L22 58L26 52L16 52L23 41Q27 21 43 17L39 8Z')
  f('#41396d', 'M22 33L50 40L78 33L75 50L50 60L25 50Z')
  f('#dfd9ff', 'M23 50L42 48L50 44L58 48L77 50L60 60L50 65L40 60Z')
  both(() => {
    glare(29, 38, 16, '#ff5274')
    s(INK, 'M40 52L8 48M40 55L13 60', 1.8)
  })
  p('#ff86ad', 'M43 49Q50 45 57 49Q50 61 43 49Z', 2)
  p(IVORY, 'M44 56H56V65H44ZM50 58V65', 1.7)
  gem(50, 27, 6, '#8b4bec')
  p('#923299', 'M25 63L50 70L75 63L68 78L50 84L32 78Z')
  s('#f292ed', 'M27 65L48 73L70 66', 3)
  both(() => {
    p('#d4eaff', 'M4 57Q12 78 40 76L27 84Q6 84 4 57Z', 2)
    f('#9348f4', 'M10 70Q18 80 33 79L27 82Q17 82 10 70')
    oval('#8179cf', 35, 76, 7, 7, 2)
  })
  gem(50, 80, 5, '#73f9ff')
}

function ox({p, f, s, oval, both, gem, glare}: Pen) {
  p('#663541', 'M24 41L8 61L17 87L41 88L50 93L59 88L83 87L92 61L76 41Z')
  both(() => {
    p('#473244', 'M12 68L10 89L18 95H35L38 69Z')
    p('#b56034', 'M5 49L17 55L32 49L38 68L17 77L4 69Z')
    s(GOLD, 'M9 55L19 60L27 57M9 66L17 71L31 65', 3)
    s('#f38942', 'M15 88L19 82L27 82L30 88', 3)
    p('#e2934d', 'M29 34L7 34Q11 50 30 46Z')
    p('#d98b48', 'M31 16Q13 24 5 4Q-2 36 29 36Z')
    f(LIGHT, 'M24 20Q12 23 5 10Q7 28 24 26Z')
    s('#754033', 'M16 20L13 31M23 20L20 34')
  })
  p('#924944', 'M18 23L31 11L50 14L69 11L82 23L76 44L81 53L69 54L65 70H35L31 54L19 53L24 44Z')
  f('#d27843', 'M23 25L33 15L50 19L67 15L77 25L65 24L50 52L35 24Z')
  p('#48374c', 'M19 20L37 24L50 9L63 24L81 20L75 34L64 33L50 46L36 33L25 34Z')
  s(GOLD, 'M22 24L39 28L50 39L61 28L78 24', 3)
  gem(50, 25, 8, '#ff521e')
  both(() => glare(25, 38, 17, '#ffb51b'))
  oval('#bc765b', 50, 58, 21, 13)
  f('#ffcd94', 'M31 56Q38 42 62 49Q40 48 31 61Z')
  both(() => oval(INK, 41, 56, 4, 3.5, 0))
  s(INK, 'M42 56C31 72 43 77 50 77S69 72 58 56', 7)
  s(GOLD, 'M42 56C31 72 43 77 50 77S69 72 58 56', 4)
  s(LIGHT, 'M41 72Q45 76 49 76', 2)
}

function tiger({p, f, s, oval, both, glare, paws}: Pen) {
  p('#9d3225', 'M24 46L11 74L40 87L60 87L89 74L76 46Z')
  paws('#eb6425', IVORY)
  both(() => {
    p('#ff7332', 'M25 66L3 60L10 44L5 44L9 26L20 29L19 16L35 24Z')
    p('#ff9b3b', 'M18 29C7 9 23 -2 37 15L34 30Z')
    f(INK, 'M20 24Q14 7 30 15Z')
    p('#e85424', 'M29 72L4 79L13 65L5 65L12 52L31 54Z')
    s(GOLD, 'M9 74L24 66M11 61L27 57', 2.6)
  })
  p('#ff9735', 'M50 9L63 5L61 13L79 20L75 34L85 45L75 45L84 58L64 56L50 70L36 56L16 58L25 45L15 45L25 34L21 20L39 13L37 5Z')
  f('#ffce54', 'M50 12L58 10L54 16L71 21L57 21L50 42L43 21L29 21L46 16L42 10Z')
  f(INK, 'M47 14H53L51 34L50 40L49 34ZM37 15H63L51 19H49ZM34 21H66L50 26ZM36 28H64L50 33Z')
  both(() => {
    f(IVORY, 'M24 43L33 37L49 44L34 58L20 56L30 48Z')
    f(INK, 'M23 25L34 28L26 30ZM19 42L33 43L28 46ZM23 54L36 48L31 53Z')
    glare(27, 33, 19, '#ffcc35')
  })
  p('#4b102b', 'M30 48Q50 41 70 48L64 67L56 75H44L36 67Z')
  f('#ff5c59', 'M40 66Q50 57 60 66L55 72H45Z')
  both(() => {
    p(IVORY, 'M31 47L42 50L37 67Z', 1.8)
    f(IVORY, 'M43 70L46 63L48 71Z')
    oval(IVORY, 42, 48, 8, 6, 1.6)
  })
  f(INK, 'M42 43Q50 39 58 43L50 50Z')
  s('#ffdf77', 'M30 76L50 84L70 76', 3)
}

function rabbit({p, f, s, oval, both, gem, glare}: Pen) {
  oval('#70467c', 50, 52, 42, 38, 3)
  oval('#ffca67', 50, 52, 40, 36, 0)
  oval('#52386f', 50, 47, 36, 32, 0)
  both(() => {
    p('#ee77ad', 'M34 61Q21 79 3 51Q1 79 25 83L11 91L41 85Z')
    s('#ffcbe3', 'M7 65Q17 82 33 70')
    p('#f7edff', 'M21 90Q24 75 36 76L43 94H25Z')
    p('#ffeefe', 'M32 38Q10 13 21 3Q33 1 46 32Z')
    f('#f276ab', 'M34 33Q19 13 24 9Q30 11 41 32Z')
    s(GOLD, 'M25 25L37 18', 3.4)
  })
  p('#65488b', 'M36 51L21 84L38 81L32 90H68L62 81L79 84L64 51Z')
  p('#e4dcff', 'M50 24Q76 24 76 46L82 55L74 54Q71 67 50 67Q29 67 26 54L18 55L24 46Q24 24 50 24Z')
  f('#fff7ff', 'M27 47Q31 20 62 29L55 32L70 38Q62 58 33 57Z')
  both(() => {
    glare(30, 43, 15, '#ff3289')
    f('#fd81ae', 'M26 49L40 52L34 55Z')
    s('#bc5777', 'M50 54L46 57', 1.6)
    p('#ffebff', 'M24 62L40 66L36 77L21 71Z', 2)
  })
  f(INK, 'M46 51H54L50 55Z')
  p(GOLD, 'M39 26Q50 39 61 26Q58 45 50 41Q42 45 39 26Z', 1.7)
  gem(50, 31, 4, '#f151a1')
  p('#ffb844', 'M19 58Q49 95 81 58Q78 82 50 92Q22 82 19 58Z')
  f(LIGHT, 'M22 64Q50 92 78 64Q53 101 22 64')
  gem(50, 77, 8, '#8e66fa')
}

function dragon({p, f, s, oval, both, gem, glare}: Pen) {
  // 盘绕的尾身从左下转向右侧，双爪围住雷珠。
  p('#18609a', 'M58 48L91 59L85 64L96 72L84 74Q89 91 58 94H26Q3 89 12 75L3 65L18 66L12 54Z')
  s('#48e6fa', 'M70 56C99 84 63 92 32 86Q12 82 22 71', 5)
  both(() => {
    p('#20a0b6', 'M36 20L11 16L22 31L4 25L15 40L7 39L23 55L13 59L31 66L46 47Z')
    f('#a6fffc', 'M14 30L30 36L18 24L35 31L30 44Z')
    p(GOLD, 'M39 25L29 9L31 2L23 9L26 17L16 11L12 3L10 16L27 25L33 32Z', 2.2)
    f(LIGHT, 'M13 13L32 23L27 14L36 24L31 25Z')
  })
  p('#51deed', 'M50 6L61 21L74 21L72 36L80 46L67 44L73 57L50 76L27 57L33 44L20 46L28 36L26 21L39 21Z')
  f('#1866ab', 'M50 16L59 28L66 28L56 34L50 47L44 34L34 28L41 28Z')
  both(() => {
    glare(27, 32, 18, '#ffcf36')
    f(IVORY, 'M27 22L46 31L41 32L26 26ZM34 42L29 53L43 47L35 57L46 56L40 67L26 56L31 54L25 51Z')
    p('#84fff6', 'M19 73Q26 57 42 64L36 70L45 76L34 76L36 84L25 80Z')
  })
  p('#132443', 'M34 46L66 46L61 64L50 70L39 64Z')
  f('#f23e6f', 'M43 61Q50 55 57 61L50 67Z')
  both(() => p(IVORY, 'M35 51L44 52L42 61Z', 1.4))
  p('#3198a5', 'M34 49L39 41L50 43L61 41L66 49L60 54H40Z', 2)
  both(() => {
    s(INK, 'M41 46L45 48', 3)
    const whisker = 'M38 51C20 42 1 64 5 43Q7 37 12 47'
    s(INK, whisker, 4.8)
    s(LIGHT, whisker, 2.4)
  })
  gem(50, 22, 6, '#56fcfe')
  oval('#3478f7', 50, 78, 12, 12)
  oval('#39dcff', 48, 76, 9, 9, 0)
  f('#ffffff', 'M52 65L41 78H49L47 90L60 74H52Z')
}

function snake({p, f, s, both, gem, glare}: Pen) {
  p('#1c6967', 'M50 58C45 66 26 52 13 67C-6 96 49 94 69 92Q99 88 94 63Q88 76 80 70Z')
  s('#59f794', 'M17 70C-1 92 68 95 89 76', 4)
  p('#35b792', 'M50 8Q8 4 6 33C4 54 23 60 32 73L50 84L68 73C77 60 96 54 94 33Q92 4 50 8Z')
  both(() => {
    p('#224255', 'M33 14Q0 28 23 52L36 62L27 37Z', 2)
    f('#ffdb5c', 'M17 24L26 32L20 45L12 35Z')
    f(INK, 'M18 29L21 33L19 39L17 35Z')
    s('#84ffd6', 'M10 28Q14 13 33 12', 3)
    s('#055269', 'M18 50L31 66', 2.5)
  })
  p('#ffd983', 'M28 40Q36 83 50 83Q64 83 72 40Z')
  s('#ae6035', 'M35 60Q50 69 65 60M39 70Q50 76 61 70')
  p('#30c490', 'M23 21L35 22L50 12L65 22L77 21L74 39L60 49L50 55L40 49L26 39Z')
  f('#8bffc4', 'M28 25L50 23L72 25L56 31L50 46L44 31Z')
  gem(50, 20, 7, '#e72c78')
  both(() => glare(28, 31, 17, '#f8ff41'))
  p('#97265d', 'M35 43L50 47L65 43L58 57L50 61L42 57Z', 2)
  both(() => p(IVORY, 'M36 44L45 46L39 57Z', 1.6))
  s(INK, 'M50 55Q55 62 50 71L43 78M50 71L54 81', 4)
  s('#ff4073', 'M50 55Q55 62 50 71L43 78M50 71L54 81', 2)
  p('#20926d', 'M21 69Q43 77 66 70L84 64Q87 84 46 87Q25 89 21 69Z')
  s('#79f9ae', 'M26 73Q47 84 80 70', 3)
  gem(44, 80, 4, '#c3276f')
}

function horse({p, f, s, oval, gem}: Pen) {
  // 侧身扬蹄，火焰鬃毛向身后展开。
  p('#ae2748', 'M47 63C25 32 16 62 4 33Q2 48 10 57L3 55Q8 77 39 77Z')
  f('#ff7c2a', 'M38 66Q17 55 10 48L17 63L9 61Q21 73 38 70Z')
  p('#9d403a', 'M32 61Q13 62 25 80L18 93L31 94L43 77L56 83L65 95L76 92L65 71Z')
  p('#ff6036', 'M44 66L28 65L15 57L27 55L12 42L26 43L4 17L27 25L15 10Q29 20 40 13L34 4L57 11L65 21Z')
  f('#ffda4c', 'M41 57L24 48L33 49L18 29L34 35L26 19L49 24L46 12L56 17Z')
  p('#b84a37', 'M26 68Q32 41 50 27L46 6L62 15L74 4L73 20L85 29L95 49L86 61L65 51L58 43L60 62L80 60L91 72L84 81L73 73L59 81L36 80Z')
  f('#fb8440', 'M29 66L49 34L59 34L49 63L58 73L41 75Z')
  f('#ff9e50', 'M54 17L72 22L87 43L80 43L72 34L57 33Z')
  p('#533148', 'M51 26L53 16L75 21L88 40L81 46L72 33L58 36L45 45Z', 2)
  s(GOLD, 'M49 39L58 30L76 26L85 40', 3)
  p(INK, 'M56 25L77 31Q65 44 56 25Z', 1.5)
  f('#fff9a5', 'M59 28L75 32Q64 40 59 28Z')
  oval('#ff5526', 68, 33, 1.9, 2, 0)
  s(LIGHT, 'M55 22L71 26', 2)
  p('#632d3a', 'M79 42L90 40L95 49L86 61L73 54Z')
  oval(INK, 88, 48, 2.2, 3, 0)
  s(GOLD, 'M80 42L73 54L56 39', 3)
  s(INK, 'M81 55L87 55')
  p('#712f48', 'M28 53L41 45L54 51L57 65L41 76L26 68Z')
  s(GOLD, 'M32 53L40 49L50 53M29 65L41 71L53 64', 3)
  gem(41, 60, 7, '#ff5028')
  p('#e07136', 'M46 67L63 56L76 56L83 66L74 72L68 66L51 78Z')
  f('#352443', 'M70 56L77 55L85 66L75 73L70 68ZM24 84L35 85L31 94L18 93ZM61 88L71 84L76 92L65 95Z')
  s(GOLD, 'M68 58L69 65M24 84L35 85M61 88L70 84')
}

function sheep({p, f, s, oval, both, gem, glare}: Pen) {
  p('#463666', 'M31 51L12 85L28 82L24 93L50 87L76 93L72 82L88 85L69 51Z')
  both(() => {
    p('#d6a972', 'M20 48C-9 32 9 5 31 15L46 29L32 40L16 33L15 42Z')
    p('#be6f33', 'M32 13Q1 7 5 40C8 64 36 66 35 42C35 27 14 26 15 41Q17 47 23 44Q19 39 22 38C29 36 30 52 17 49Q7 46 12 30Q17 20 32 31Z')
    s('#fff18f', 'M31 17C8 9 0 44 16 52Q29 57 31 43', 3)
    s('#74383b', 'M12 20L19 25M22 14L25 26M5 34L11 35M9 49L15 45', 1.8)
    p('#fff3ce', 'M29 44L16 62L36 58Z')
    p('#e9c68b', 'M19 68Q9 80 27 82L46 77L35 63Z')
    s('#64eabc', 'M19 72L31 77L39 74', 3)
  })
  p('#e8dac1', 'M28 39Q18 22 31 18Q29 8 42 10Q51 -3 60 10Q73 9 70 19Q83 21 73 39L73 51Q83 56 73 65Q72 74 60 70L50 79L40 70Q28 74 27 65Q17 56 27 51Z')
  p('#64516c', 'M27 35Q50 21 73 35L66 52L56 62H44L34 52Z')
  both(() => glare(31, 40, 15, '#6dffd2'))
  f('#fff8db', 'M28 23Q28 15 38 16Q39 4 50 9Q60 4 62 16Q72 15 72 23L67 31L50 36L33 31ZM25 59L32 54L42 65L50 66L43 68Q30 70 25 59')
  s(INK, 'M28 31Q42 37 50 30Q58 37 72 31')
  f('#ffcab7', 'M45 52H55L50 57Z')
  gem(50, 24, 8, '#24c99b')
  p(GOLD, 'M38 87Q42 83 42 76C42 67 58 67 58 76Q58 83 62 87Z')
  oval(GOLD, 50, 91, 4, 4, 2)
  s(LIGHT, 'M46 81L47 75M40 84H58', 2.5)
}

function monkey({p, f, s, oval, both, gem, glare, paws}: Pen) {
  const tail = 'M65 79C99 85 99 48 85 56Q79 60 84 65'
  s(INK, tail, 10)
  s('#d1672c', tail, 5)
  p('#e33747', 'M33 52L13 79L26 76L16 88L64 81L86 90L75 61Z')
  paws('#934343', GOLD)
  p('#3e344e', 'M29 54L69 50L72 77L48 85L26 80Z')
  s(GOLD, 'M32 69L50 78L65 69', 4)
  both(() => {
    p('#c95629', 'M41 21Q29 -3 4 7Q15 5 23 14L16 15L35 22L27 23L42 29Z')
    s(GOLD, 'M14 7Q32 9 39 22')
    oval('#f89451', 20, 41, 11, 12)
    oval('#9e3035', 20, 41, 6, 7, 0)
  })
  p('#ea762d', 'M22 31L15 23L27 25L24 16L40 19L35 10L46 13L53 4L60 16L75 12L73 23L84 20L77 33L79 46L69 59L50 67L31 59L21 46Z')
  f('#ffbc40', 'M24 31L31 28L28 20L46 23L43 17L53 9L58 20L70 17L69 26L76 26L65 35L49 47Z')
  p('#ffc38b', 'M50 36C23 13 20 50 33 51Q32 63 50 62Q68 63 67 51C80 50 77 13 50 36Z', 2)
  both(() => glare(31, 38, 15, '#ef4527'))
  f(INK, 'M46 46H54L50 49Z')
  p(IVORY, 'M38 52Q50 55 64 49Q54 64 38 52Z', 1.7)
  p(GOLD, 'M23 26L43 25L50 18L57 25L77 26L74 33L55 30L50 35L45 30L26 33Z', 2)
  s(LIGHT, 'M27 28H43M57 28H73')
  gem(50, 26, 6, '#ed214a')
  // 横扫的混铁棍，棍头压在最前景。
  s(INK, 'M8 85L92 48', 11)
  s('#b5213d', 'M8 85L92 48', 7)
  s(GOLD, 'M8 85L21 79M79 54L92 48', 7)
  s(LIGHT, 'M8 83L20 78M79 52L92 46')
  oval('#f6ad62', 30, 75, 8, 7)
  oval('#f6ad62', 69, 58, 8, 7)
  s('#b7492b', 'M27 76L28 81M67 59L68 63')
}

function rooster({p, f, s, oval, both, gem, glare}: Pen) {
  both(() => {
    p('#365598', 'M29 66C0 65 2 16 21 16L18 30L25 26L22 40L34 35Z')
    s('#44e6ed', 'M14 27Q3 44 27 61', 4)
    p('#ec7140', 'M32 70L21 94L31 89L29 95L43 87L42 71Z')
    s(LIGHT, 'M34 78L29 88')
  })
  p('#831e4b', 'M30 35L70 35L80 67L50 89L20 67Z')
  both(() => {
    p('#c4244d', 'M32 49L4 35L6 54L16 61L6 58L13 71L37 81L32 72L45 75Z')
    f('#ff9194', 'M6 39L30 56L34 70L11 53L24 58L10 49Z')
    s(GOLD, 'M10 62L26 72L19 65L33 72', 2.7)
  })
  p('#fce1b9', 'M50 16L65 22L77 30L70 35L79 49L68 46L74 59L63 56L67 68L50 60L33 68L37 56L26 59L32 46L21 49L30 35L23 30L35 22Z')
  f('#fffdf1', 'M50 27L69 31L64 36L73 45L60 49L65 55L50 52L35 55L40 49L27 45L36 36L31 31Z')
  p('#eb304e', 'M42 33Q22 23 30 12Q36 8 42 16Q41 2 51 3Q59 4 57 15Q72 5 72 17Q73 26 58 33Z')
  f('#ff95a0', 'M49 21Q42 7 52 6ZM34 14L39 24Q29 18 34 14M62 21L68 14Q71 20 62 21')
  p('#de2949', 'M47 45Q33 55 42 65Q47 68 50 61Q53 68 58 65Q67 55 53 45Z')
  both(() => glare(30, 36, 16, '#ff7436'))
  p(GOLD, 'M50 39L64 47L50 58L36 47Z')
  f(LIGHT, 'M50 41L60 47H40Z')
  s('#9b3721', 'M39 48H61')
  gem(50, 29, 5, '#00bcc5')
  gem(50, 75, 6, '#7b4edd')
  oval(INK, 46, 45, 1, 1, 0)
  oval(INK, 54, 45, 1, 1, 0)
}

function dog({p, f, s, oval, both, gem, glare, paws}: Pen) {
  both(() => {
    p('#3354ba', 'M27 72C4 72 0 53 10 43L12 49L17 35L18 54L27 45Z')
    f('#52d9ff', 'M20 66L8 53L15 56L16 49L23 63Z')
  })
  p('#303458', 'M30 51L12 80L28 75L22 93L50 82L78 93L72 75L88 80L70 51Z')
  paws('#495d9f', '#9cedff')
  p('#384784', 'M21 34L15 4L38 19L50 15L62 19L85 4L79 34L89 48L78 47L85 58L67 63L50 73L33 63L15 58L22 47L11 48Z')
  both(() => {
    f('#92b8fd', 'M20 11L38 24L23 33ZM16 45L29 29L25 43L34 42L24 49Z')
    f('#472a65', 'M24 18L33 23L26 28Z')
    f('#d9faff', 'M31 42L42 45L50 26L50 69L40 61L22 55L34 54L27 47L38 50Z')
    glare(28, 35, 18, '#4dfcff')
    p('#61cafa', 'M36 26L31 17L42 20L47 32Z', 1.6)
  })
  gem(50, 23, 5, '#00c7ff')
  p('#452344', 'M38 53L62 53L56 66H44Z', 2)
  f(IVORY, 'M39 54L45 55L43 63ZM61 54L55 55L57 63Z')
  p('#a4c5fd', 'M36 49L50 39L64 49L59 56H41Z', 2)
  f(INK, 'M42 46Q50 43 58 46L50 53Z')
  s('#c1ffff', 'M46 46H50', 1.6)
  both(() => {
    oval(GOLD, 25, 66, 5, 5, 2)
    oval('#529aff', 36, 71, 5, 6, 2)
  })
  p('#245daa', 'M50 66L61 72L60 83L50 94L40 83L39 72Z')
  gem(50, 79, 8, '#20cdff')
}

function boar({p, f, s, oval, both, gem, glare}: Pen) {
  p('#6f3848', 'M13 48L6 66L18 82L14 95H35L40 88L50 91L60 88L65 95H86L82 82L94 66L87 48Z')
  both(() => {
    p('#514760', 'M5 44L24 34L37 66L17 83L5 74Z')
    s('#aca5c1', 'M9 48L18 44M9 71L17 78L28 67', 3)
    p('#f19689', 'M26 38L5 15L24 13L37 22Z')
    f('#a53849', 'M11 18L23 18L30 26L23 30Z')
    p(IVORY, 'M7 51L4 33L18 45Z', 2.4)
    s(GOLD, 'M19 86L32 88')
    s(INK, 'M22 95L25 90')
  })
  p('#ba6665', 'M22 25L38 16L50 20L62 16L78 25L87 54L72 75L50 84L28 75L13 54Z')
  f('#e59981', 'M19 50L28 27L50 31L72 27L81 50L68 69L50 74L32 69Z')
  p('#40263e', 'M24 30L34 25L28 9L43 15L50 3L57 15L72 9L66 25L76 30L61 33L50 43L39 33Z')
  f('#aa4246', 'M36 18L46 22L50 11L54 22L64 18L59 26L50 32L41 26Z')
  gem(50, 29, 6, '#ff6c31')
  both(() => {
    glare(27, 38, 17, '#ff5328')
    p('#ffd994', 'M35 57Q21 65 14 39Q7 71 36 72Z')
    f(IVORY, 'M14 47Q11 66 31 69Q17 62 14 47')
  })
  oval('#6d283c', 50, 67, 17, 10)
  f('#fb7084', 'M40 73Q50 64 60 73Q50 79 40 73')
  oval('#fb8c95', 50, 57, 19, 12)
  s('#ffd3ac', 'M35 55Q39 48 52 48', 2.8)
  both(() => oval('#571c36', 43, 57, 3.5, 5.5, 0))
  s(GOLD, 'M33 80L50 87L67 80', 3)
}

function spirit({p, f, s, both, glare}: Pen) {
  p('#8f63fc', 'M47 94C43 71 14 79 12 52Q9 34 27 17L26 30Q44 24 44 5Q68 13 71 31L77 19Q105 65 66 76Q69 87 81 82Q68 101 47 94Z', 4.5)
  f('#66dafe', 'M24 55Q21 42 40 32L40 40L55 20L69 41L76 34Q89 63 61 72L57 87Q48 71 33 68Z')
  p('#32255f', 'M27 42Q50 52 73 42Q74 67 50 72Q26 67 27 42Z')
  both(() => glare(31, 50, 17, '#75ffd3'))
  s('#defffc', 'M40 35L53 21', 3)
}

const figures = [rat, ox, tiger, rabbit, dragon, snake, horse, sheep, monkey, rooster, dog, boar]

function renderFigure(draw: (pen: Pen) => void, size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d')!
  c.scale(size/100, size/100)
  draw(brush(c))
  return canvas
}

/** 第 5 关起按地支顺序排列，头像和战场共用同一套图形。 */
export function renderZodiac(stage: number): HTMLCanvasElement {
  const figure = figures[stage - 5]
  if (!figure) throw new RangeError('生肖关卡编号应在 5 至 16 之间')
  return renderFigure(figure, 192)
}

export function renderWisp(): HTMLCanvasElement {
  return renderFigure(spirit, 96)
}
