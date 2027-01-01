// System component help guides (src/ui/component-help.js).
export const EN_HELP = Object.freeze({
  // Common help menu / dialog labels
  '使用说明…': 'Help…',
  '{name} · 使用说明': '{name} · Help',
  '关闭': 'Close',

  // CONST1
  '常量 1 · 使用说明': 'Constant 1 · Help',
  [`OUT 始终输出 1。需要让某个输入一直有效时，把它接到 OUT。

试一试
把 OUT 接到灯泡的 IN，灯会一直亮。再从这根线上引出分支，就能同时点亮另一盏灯。

同一根线上只能有一个输出端。需要手动改变信号时，换用开关。`]: `OUT always outputs 1. Connect an input to OUT whenever you want it to stay active.

Try it
Connect OUT to a lamp's IN and the lamp stays lit. Branch off that wire to light a second lamp at the same time.

A wire net can have only one output driver. Use a toggle switch when you need to change the signal manually.`,

  // TOGGLE
  '开关 TOGGLE · 使用说明': 'Toggle Switch (TOGGLE) · Help',
  [`单击中央开关切换 OUT。每点一次，输出就在 0 和 1 之间切换。松开鼠标后保持当前值。

试一试
把 OUT 接到灯泡的 IN。单击开关点亮灯泡，再点一次熄灭。要手动产生一个上升沿，先确保开关为 0，再切到 1。`]: `Click the center switch to toggle OUT. Each click flips the output between 0 and 1, and it holds its value after you release the mouse.

Try it
Connect OUT to a lamp's IN. Click the switch to turn the lamp on, and click again to turn it off. To generate a manual rising edge, make sure the switch is 0 first, then switch it to 1.`,

  // GAMEPAD8
  'Gamepad 8 · 使用说明': 'Gamepad 8 · Help',
  '双击图标打开放大操作窗口，用鼠标操作按键。底边从左到右 D0～D7 依次对应上、下、左、右、A、B、C、D。按住为 1，松开为 0，可同时操作。右键修改映射。同键会驱动所有匹配的手柄。':
    'Double-click the icon to open the enlarged control window and operate buttons with the mouse. Along the bottom edge from left to right, D0–D7 map to Up, Down, Left, Right, A, B, C, and D. Holding outputs 1 and releasing outputs 0; multiple buttons can be pressed simultaneously. Right-click to customize key mappings. A mapped key drives all matching gamepads.',

  // KEYBOARD8
  'Keyboard 8 · 使用说明': 'Keyboard 8 · Help',
  '双击图标打开键盘，点击「映射物理键盘」接收输入。Esc 和点击外部不会解除映射。点击「取消映射」或关闭窗口即可解除。一次只能映射一个键盘，鼠标始终可点击键帽。底边从左到右为 D0～D7，左侧为 ACK 和 CLR，右侧为 READY。输入 ASCII 字符进入 16 字节 FIFO，满时丢弃新字符。READY 高表示可读，D0 为最低位。ACK 每次上升沿取走队首，CLR 高时清空并禁止写入。READY 接 ACK 会自动读走字符。\n\n终端输入（十六进制）\nEsc 发送 1B，Ctrl+A～Z 发送 01～1A，Alt+字符先发 1B 再发字符。方向键 ↑ ↓ → ← 依次发送 1B 5B 41 / 42 / 43 / 44（前两个字节相同）。点击虚拟 Shift、Ctrl、Alt 可修饰下一个字符。映射期间 Ctrl+C 等组合键交给键盘。每次 ACK 只读一个字节，空间不足时整次按键不写入。':
    'Double-click the icon to open the keyboard, then click "Capture Physical Keyboard" to receive input. Pressing Esc or clicking outside will not release capture; click "Release Capture" or close the window to stop. Only one keyboard can capture at a time, while on-screen keys can always be clicked with the mouse. Along the bottom edge from left to right are D0–D7; on the left are ACK and CLR; on the right is READY. Typed ASCII characters enter a 16-byte FIFO, and new characters are dropped when full. READY high means data is available, with D0 as the least significant bit. Each rising edge on ACK pops the front byte; CLR high clears the queue and blocks writes. Connecting READY to ACK automatically consumes characters.\n\nTerminal Input (Hex)\nEsc sends 1B, Ctrl+A–Z sends 01–1A, and Alt+key sends 1B followed by the character. Arrow keys ↑ ↓ → ← send 1B 5B 41 / 42 / 43 / 44 respectively (sharing the first two bytes). Click the virtual Shift, Ctrl, or Alt keys to modify the next character. While captured, shortcuts like Ctrl+C go to the keyboard. Each ACK reads one byte; if there is not enough space in the FIFO, the entire key sequence is dropped.',

  // TOGGLE4
  '4 位输入 TOGGLE4 · 使用说明': '4-Bit Input (TOGGLE4) · Help',
  [`单击其中一个开关，只改变对应的输出位。默认方向从上到下是 BIT 0、1、2、3，分别代表 1、2、4、8。把打开的各位相加就得到当前数值。

试一试
把 BIT 0～3 分别接到十六进制数码管的 D0～D3。只打开 BIT 1 和 BIT 3，数码管会显示 A（十进制 10）。

需要用一条 4 位数据线传输时，先接 4 位插头。`]: `Click any switch to flip only its corresponding output bit. In the default orientation from top to bottom, the pins are BIT 0, 1, 2, and 3, representing values 1, 2, 4, and 8. Adding the active bits gives the current value.

Try it
Connect BIT 0–3 to D0–D3 on a Hex Display. Turning on only BIT 1 and BIT 3 displays A (decimal 10).

To carry the signal over a single 4-bit bus, connect a 4-Bit Plug first.`,

  // BUTTON
  '按钮 BUTTON · 使用说明': 'Push Button (BUTTON) · Help',
  [`用鼠标左键按住中央按钮，OUT 输出 1。松开、取消操作或窗口失去焦点时，输出回到 0。

试一试
把 OUT 接到灯泡，按多久就亮多久。接到上升沿触发的 CLK 时，每次按下产生一个上升沿，持续按住不会重复触发。`]: `Hold the left mouse button on the center button to output 1 on OUT. Releasing the button, canceling the action, or losing window focus returns OUT to 0.

Try it
Connect OUT to a lamp: it stays lit for as long as you hold the button. When connected to a rising-edge CLK input, each press produces one rising edge; holding it down does not retrigger.`,

  // CLOCK
  '时钟 CLOCK · 使用说明': 'Clock (CLOCK) · Help',
  [`OUT 在 0 和 1 之间交替变化。一个周期包含一次上升沿和一次下降沿。右键选择「设置周期…」输入频率（Hz），数值越大，变化越快（有效范围 0.002～1000 Hz，默认 100 Hz；超出范围也可保存，按边界速率运行）。

试一试
把 OUT 接到灯泡。右键选择「自动/手动」，自动模式下可看到灯反复亮灭。切到手动模式，填入运行周期数 3，点击「运行」，时钟会运行 3 个周期后停止。

计数记录已发出的上升沿。「重置计数」会中断当前手动任务并清零计数。右键「显示内容」可在右上角的周期计数与实际频率之间切换。封装需要时钟时，请在主图纸放置时钟，通过输入管脚送入封装。`]: `OUT alternates between 0 and 1. One cycle consists of one rising edge and one falling edge. Right-click and choose "Set Period…" to enter a frequency (Hz) — higher values toggle faster (effective range 0.002–1000 Hz, default 100 Hz; out-of-range values can still be saved and run clamped to the boundary rate).

Try it
Connect OUT to a lamp. Right-click and choose "Auto / Manual"; in Auto mode, the lamp blinks continuously. Switch to Manual mode, enter 3 cycles, and click "Run" to run for 3 cycles and stop.

The counter tracks emitted rising edges. "Reset Count" aborts any active manual run and resets the counter to 0. Right-click "Display" to switch the top-right readout between cycle count and actual frequency. When a custom component needs a clock, place the clock on the main sheet and feed it through an input pin.`,

  // NOT
  '非门 NOT · 使用说明': 'NOT Gate · Help',
  [`输入 A 取反后从 Y 输出。A 为 0 时，Y 为 1。A 为 1 时，Y 为 0。悬空的 A 按 0 处理。

试一试
把开关接到 A，灯泡接到 Y。开关关闭时灯亮，开关打开时灯灭。`]: `Inverts input A and outputs it on Y. When A is 0, Y is 1. When A is 1, Y is 0. A floating A input is treated as 0.

Try it
Connect a toggle switch to A and a lamp to Y. The lamp is on when the switch is off, and off when the switch is on.`,

  // AND
  '与门 AND · 使用说明': 'AND Gate · Help',
  [`只有 A 和 B 同时为 1，Y 才输出 1。任一输入为 0 或悬空，Y 都输出 0。

试一试
用两个开关分别控制 A 和 B，Y 接灯泡。只打开一个开关时灯不亮，两个都打开时灯才亮。`]: `Y outputs 1 only when both A and B are 1. If either input is 0 or floating, Y outputs 0.

Try it
Connect two toggle switches to A and B, and a lamp to Y. Turning on just one switch keeps the lamp off; turning on both lights it up.`,

  // OR
  '或门 OR · 使用说明': 'OR Gate · Help',
  [`A 和 B 中只要有一个为 1，Y 就输出 1。两个都为 1 时，Y 也为 1。两个都为 0 时，Y 输出 0。

试一试
把两个按钮分别接到 A 和 B，Y 接灯泡。按住任意一个或同时按住两个，灯都会亮。全部松开后灯灭。`]: `Y outputs 1 if either A or B is 1. When both are 1, Y is also 1. When both are 0, Y outputs 0.

Try it
Connect two push buttons to A and B, and a lamp to Y. Holding either button or both lights the lamp; releasing both turns it off.`,

  // DELAY
  '延迟门 DELAY · 使用说明': 'Delay Gate (DELAY) · Help',
  [`OUT 在下一轮传播时输出本轮读到的 IN。每串联一个延迟门，信号就多经过一轮传播，数值保持不变。

试一试
把开关接到 IN，OUT 接灯泡。切换后，灯泡最终与开关一致。传播轮次发生在一次电路求值内部，所以肉眼通常看不到等待过程。

要让灯按固定时间闪烁，请使用时钟 CLOCK。`]: `OUT outputs the value read from IN on the next propagation round. Each delay gate in series adds one propagation round without changing the value.

Try it
Connect a toggle switch to IN and a lamp to OUT. After toggling, the lamp settles to match the switch. Propagation rounds happen within a single evaluation, so the delay is normally not visible to the eye.

To blink a lamp at a timed interval, use a Clock (CLOCK).`,

  // LAMP
  '灯泡 LAMP · 使用说明': 'Lamp (LAMP) · Help',
  [`IN 为 1 时灯亮，为 0 或悬空时灯灭。灯泡只观察信号，没有输出管脚。

试一试
把开关的 OUT 接到 IN，再切换开关。检查现有电路时，可以从要观察的导线上引出分支接到灯泡，不必断开原来的连接。`]: `Lights up when IN is 1; stays off when IN is 0 or floating. A lamp only observes a signal and has no output pin.

Try it
Connect a toggle switch's OUT to IN and flip the switch. To inspect an existing circuit, branch off any wire to a lamp without breaking the original connection.`,

  // LAMP4
  '4 位灯泡 LAMP4 · 使用说明': '4-Bit Lamp (LAMP4) · Help',
  [`四盏灯独立显示四个输入。默认方向从上到下是 BIT 0～3。每一位为 1 时对应的灯亮，为 0 或悬空时灯灭。

试一试
将 4 位输入的四个输出按编号一一接到灯泡。只打开 BIT 0 和 BIT 2，第一盏和第三盏灯会亮，表示数值 5。

观察 4 位数据线时，用 4 位插头将它拆成四路信号。`]: `Four lamps independently display four inputs. In the default orientation from top to bottom, the pins are BIT 0–3. Each lamp lights up when its bit is 1, and stays off when 0 or floating.

Try it
Connect the four outputs of a 4-Bit Input to the matching bits of the 4-Bit Lamp. Turning on only BIT 0 and BIT 2 lights the first and third lamps, representing 5.

To inspect a 4-bit bus, use a 4-Bit Plug to split it into four single-bit signals.`,

  // 7SEG_DISPLAY
  '七段数码管 · 使用说明': '7-Segment Display · Help',
  [`每个管脚控制一个发光段，输入 1 点亮，输入 0 或悬空熄灭。

A、G、D 分别是上、中、下三条横段。F、E 是左上、左下，B、C 是右上、右下。DP 单独控制小数点。

试一试
只把 B 和 C 接到常量 1，显示数字 1。再点亮 A，就会显示 7。要直接显示四位二进制数值，可使用十六进制数码管。`]: `Each pin controls one segment: 1 turns it on, and 0 or floating turns it off.

A, G, and D are the top, middle, and bottom horizontal segments. F and E are top-left and bottom-left; B and C are top-right and bottom-right. DP controls the decimal point.

Try it
Connect only B and C to Constant 1 to display 1. Light up A as well to display 7. To display a 4-bit binary value directly, use a Hex Display.`,

  // HEX_DISPLAY
  '十六进制数码管 · 使用说明': 'Hex Display · Help',
  [`将 D0～D3 的四位输入自动显示为一个十六进制数字。D0 是最低位，各位分别代表 1、2、4、8。悬空按 0 处理，所以全部悬空时显示 0。

试一试
把 4 位输入的 BIT 0～3 按编号接到 D0～D3。只打开 D0 和 D3 对应的开关，显示 9。四位全部打开，显示 F（十进制 15）。`]: `Automatically displays the 4-bit input on D0–D3 as a single hexadecimal digit. D0 is the least significant bit, with weights 1, 2, 4, and 8. Floating inputs are treated as 0, so all floating displays 0.

Try it
Connect BIT 0–3 of a 4-Bit Input to D0–D3. Turning on only D0 and D3 displays 9; turning on all four displays F (decimal 15).`,

  // PLUG4
  '4 位插头 PLUG4 · 使用说明': '4-Bit Plug (PLUG4) · Help',
  [`插头把四根单线与一条 4 位数据线相连。默认左侧从上到下是 BIT 0～3，右侧 BUS 接 4 位数据线。信号可以双向通过，每一位只能有一个输出端驱动。

试一试
用一个插头将 4 位输入的四路输出接入 BUS，用 4 位数据线连接第二个插头的 BUS，再把第二个插头的四个单脚按编号接到 4 位灯泡。

可以旋转插头，让四个单脚与目标管脚对齐直插。`]: `Connects four single-bit wires to a 4-bit bus. By default, the left side has BIT 0–3 from top to bottom, and the right side has BUS for the 4-bit bus. Signals pass bidirectionally, and each bit can be driven by only one output.

Try it
Use one plug to combine a 4-Bit Input onto a BUS, route a 4-bit bus to a second plug's BUS, and connect the second plug's four single pins to a 4-Bit Lamp.

You can rotate a plug so its four single pins align directly with target pins.`,

  // ROM
  '只读存储器 ROM · 使用说明': 'Read-Only Memory (ROM) · Help',
  [`ROM 保存 256 个字节。A0～A7 选择地址 0x00～0xFF，D0～D7 输出该地址的 8 位数据。A0 和 D0 分别是最低位。地址变化后自动更新输出，无需时钟。

试一试
右键选择「编辑 ROM…」，将地址 0x00 的数据设为 0x01，地址 0x01 设为 0x02。开关接 A0，其余地址脚悬空。D0 和 D1 各接一盏灯，切换开关，两盏灯会交替点亮。

电路只能读取数据。要修改内容，请使用 ROM 编辑窗口。`]: `ROM stores 256 bytes. A0–A7 select address 0x00–0xFF, and D0–D7 output the 8-bit data at that address. A0 and D0 are the least significant bits. Outputs update automatically when the address changes, with no clock required.

Try it
Right-click and choose "Edit ROM…", set address 0x00 to 0x01 and address 0x01 to 0x02. Connect a toggle switch to A0 and leave the other address pins floating. Connect lamps to D0 and D1; flipping the switch alternates which lamp is lit.

The circuit can only read data. To modify contents, use the ROM editor window.`,

  // WIRE
  '单线 · 使用说明': 'Single Wire · Help',
  [`选择电线工具，依次单击两个 1 位管脚完成接线。要分出支路，可从已有导线的线身接到另一个输入管脚。

试一试
把开关的 OUT 接到灯泡的 IN，再从线身接到第二盏灯。切换开关时，两盏灯会同步亮灭。

两条线交叉经过时不会自动相连。一个相连的线网只能有一个输出端驱动，可以连接多个输入端。`]: `Select the wire tool and click two 1-bit pins in sequence to connect them. To branch off, start from an existing wire body and connect to another input pin.

Try it
Connect a toggle switch's OUT to a lamp's IN, then branch from that wire to a second lamp. Toggling the switch turns both lamps on and off together.

Crossing wires do not automatically connect. A connected wire net can have only one output driver, and can feed multiple inputs.`,

  // WIRE4
  '4 位数据线 · 使用说明': '4-Bit Bus · Help',
  [`一条数据线并排传输四路信号。选择 4 位数据线工具，依次单击两个 4 位插头的 BUS 端。需要分支时，可从已有 4 位数据线的线身接出另一条 4 位数据线。

试一试
在两端分别接上 4 位输入和 4 位灯泡，单独打开 BIT 0，检查接收端对应的灯是否点亮。

普通 1 位管脚需要通过 4 位插头接入。单线和数据线交叉时不会互相传递信号。`]: `Carries four signals in parallel on one bus. Select the 4-bit bus tool and click the BUS pins of two 4-Bit Plugs. To branch, start from an existing 4-bit bus body to draw another 4-bit bus.

Try it
Attach a 4-Bit Input and a 4-Bit Lamp at opposite ends, turn on only BIT 0, and verify that the matching lamp lights up.

Regular 1-bit pins must connect through a 4-Bit Plug. Single wires and 4-bit buses do not connect when crossing.`,

  // FRAME
  '分组框 · 使用说明': 'Group Frame · Help',
  [`选择分组框工具，在图纸上按住鼠标拖出矩形。右键选择「编辑」可设置标签和颜色。框内的元件仍可单独操作。

试一试
框住一组逻辑门，给框命名为「加法器」。拖动边框或右下角标签只会移动框本身。要一起移动电路，请把框、元件和导线一起选中后再拖动。

分组框只用于标注区域，不会改变接线和电路运行结果。`]: `Select the frame tool, then click and drag on the canvas to draw a rectangle. Right-click and choose "Edit" to set its label and color. Components inside remain individually interactive.

Try it
Draw a frame around a group of logic gates and label it "Adder". Dragging the border or the bottom-right label moves only the frame. To move the circuit together, select the frame, components, and wires before dragging.

Frames are visual annotations only and do not affect wiring or simulation.`,

  // DISPLAY_64x32
  '显存屏 64×32 · 使用说明': 'Framebuffer Display 64×32 · Help',
  [`双击显示器图标查看画面。

点亮左上角
把 WE 和 D7 接到常量 1，CLK 接开关，其余管脚悬空。把开关从 0 切到 1，左上角就会亮起。关掉开关，画面仍会保留。

选择位置
A0～A7 组成字节地址，A0 是最低位。A3～A7 选行（0～31），A0～A2 选该行的第几组（0～7）。每组有 8 个水平像素，地址从左上角 0x00 排到右下角 0xFF。

写入和清屏
D7 在最左，D0 在最右，1 亮、0 灭。先设好地址和数据，保持 WE 为 1，再给 CLK 一个上升沿，整组 8 点一起覆盖。CLK 持续为 1 时不会重复写入。
CLR 为 1 时立即清空全部 256 字节。恢复为 0 后，等下一次写入才会亮。

右键选择「查看显示器…」可放大画面并查看当前地址、数据和控制信号。`]: `Double-click the display icon to view the screen.

Light up the top-left pixel
Connect WE and D7 to Constant 1, connect CLK to a toggle switch, and leave the other pins floating. Flip the switch from 0 to 1 to light the top-left pixel. Turning the switch off keeps the image latched.

Select a position
A0–A7 form the byte address, with A0 as the least significant bit. A3–A7 select the row (0–31), and A0–A2 select the group within that row (0–7). Each group has 8 horizontal pixels, addressed from 0x00 at top-left to 0xFF at bottom-right.

Writing and clearing
D7 is leftmost and D0 is rightmost; 1 is on, 0 is off. Set the address and data first, hold WE at 1, then send a rising edge on CLK to overwrite all 8 pixels in the group. Holding CLK at 1 does not write repeatedly.
Setting CLR to 1 immediately clears all 256 bytes. After returning CLR to 0, pixels stay off until the next write.

Right-click and choose "View Display…" to enlarge the screen and inspect the current address, data, and control signals.`,

  // DOT_MATRIX_64x32
  '裸点阵 64×32 · 使用说明': 'Raw Dot Matrix 64×32 · Help',
  [`双击点阵图标查看画面。

点亮右上角
把 DIN 接到常量 1，SCLK、LAT、OE 各接一个初始为 0 的开关，R0～R4 悬空。依次打开 SCLK、LAT、OE，第 0 行最右边的点就会亮。

连续扫描
1. 每次 SCLK 上升沿从右侧移入 DIN，旧数据左移一位。按从左到右的顺序送入 64 位，可在显示当前行时准备下一行。
2. 拉低 OE 消隐。给 LAT 一个上升沿，锁存移位数据。若 LAT 与 SCLK 同时上升，锁存的是移位前的数据。
3. 用 R0～R4 选行（0～31，R0 为最低位），再拉高 OE。行号会立即生效，换行前先消隐可避免重影。
4. 逐行重复。裸点阵没有整屏显存，实际一次只亮一行。

右键选择「查看显示器…」切换观察模式
「暂留」保留最近 32 次有效刷新的行，消隐后仍可查看。「瞬时」只看实际亮点。「调试」可检查行号、移位次数及寄存器。「清除残影」只清除历史画面，保留寄存器数据。`]: `Double-click the dot matrix icon to view the screen.

Light up the top-right pixel
Connect DIN to Constant 1, connect SCLK, LAT, and OE to toggle switches initially at 0, and leave R0–R4 floating. Turn on SCLK, LAT, and OE in order to light the rightmost pixel on row 0.

Continuous scanning
1. Each rising edge on SCLK shifts DIN in from the right and shifts existing data left by 1 bit. Shift in 64 bits from left to right; you can prepare the next row while displaying the current row.
2. Pull OE low to blank the display. Send a rising edge on LAT to latch the shifted data. If LAT and SCLK rise simultaneously, LAT latches the data from before the shift.
3. Select the row using R0–R4 (0–31, with R0 as the least significant bit), then pull OE high. Row selection takes effect immediately; blanking before changing rows prevents ghosting.
4. Repeat row by row. A raw dot matrix has no full-screen framebuffer and physically lights only one row at a time.

Right-click and choose "View Display…" to switch view modes
"Persistence" retains the last 32 refreshed rows so they remain visible after blanking. "Instant" shows only currently lit pixels. "Debug" inspects the row number, shift count, and registers. "Clear Afterimage" clears only the persistence history while keeping register contents.`,

  // TONE_GENERATOR
  '可编程音调发生器 Tone Generator · 使用说明': 'Programmable Tone Generator · Help',
  [`通过数字信号驱动 Web Audio 实时发声，双击元件或右键选择「声音设置…」打开属性浮窗。

管脚说明（均支持 4 位插头 PLUG4 直插，悬空按 0 处理）
• 左侧 DATA（D0～D7）：D7 为发声使能（1 发声，0 静音）；D0～D6 为 7 位 MIDI 音符编号 0～127（D0 为最低位，60=C4，69=A4=440Hz）。
• 右上 TONE（T0～T3）：4 位音色编号 0～15（T0 为最低位）。
• 右下 VOL（V0～V3）：4 位音量等级 0～15（0 静音，15 最大）。

16 种音色
0 Square、1 Sine、2 Triangle、3 Sawtooth、4 Piano（默认）、5 Guitar、6 Violin、7 Cello、8 Flute、9 Trumpet、10 Saxophone、11 Bass、12 Organ、13 Xylophone、14 Drum、15 Noise。

外部控制与属性浮窗
默认关闭「外部音色控制」和「外部音量控制」，直接使用浮窗中的手动设置（此时 T0～T3、V0～V3 管脚置灰忽略，但不隐藏也不断开连线）。开启后实时读取对应管脚输入，浮窗内对应控件转为只读并同步显示当前值。点击「试听 (C4)」可随时试听当前音色与音量。`]: `Drives real-time Web Audio synthesis from digital signals. Double-click the component or right-click and choose "Sound Settings…" to open its settings window.

Pinout (all support direct 4-Bit Plug PLUG4 connection; floating inputs count as 0)
• Left DATA (D0–D7): D7 is sound enable (1 plays, 0 mutes); D0–D6 are the 7-bit MIDI note number 0–127 (D0 is LSB; 60 = C4, 69 = A4 = 440Hz).
• Top-right TONE (T0–T3): 4-bit timbre index 0–15 (T0 is LSB).
• Bottom-right VOL (V0–V3): 4-bit volume level 0–15 (0 = mute, 15 = max).

16 Timbres
0 Square, 1 Sine, 2 Triangle, 3 Sawtooth, 4 Piano (default), 5 Guitar, 6 Violin, 7 Cello, 8 Flute, 9 Trumpet, 10 Saxophone, 11 Bass, 12 Organ, 13 Xylophone, 14 Drum, 15 Noise.

External Control & Settings Window
"External Tone Control" and "External Volume Control" are off by default, using the manual settings in the window (T0–T3 and V0–V3 pins are grayed out and ignored, without hiding or disconnecting wires). When enabled, the corresponding pins are read in real time and the window controls become read-only while displaying the live value. Click "Preview (C4)" to audition the current timbre and volume at any time.`,

  // BUZZER
  '有源蜂鸣器 Buzzer · 使用说明': 'Active Buzzer · Help',
  [`单输入 1-bit 开关控制发声的音频终端，双击元件或右键选择「蜂鸣器设置…」打开属性浮窗。

管脚说明
• EN：发声使能输入。输入 1 时按当前参数持续发声，输入 0 或悬空时静音。

参数设置（均支持发声过程中实时调节）
• 频率：20～20000 Hz（默认 1000 Hz），支持对数滑块微调与精确数字输入。
• 音量：0～100%（默认 50%）。
• 波形：方波（默认）、正弦波、三角波、锯齿波。
• 静音：勾选后强制静音，不影响连线与其它参数。
• 试听：点击「试听」可随时试听当前频率、波形与音量。`]: `A single-input 1-bit audio output component. Double-click the component or right-click and choose "Buzzer Settings…" to open its settings window.

Pinout
• EN: Sound enable input. Plays continuously with current settings when 1; mutes when 0 or floating.

Settings (all adjustable in real time while playing)
• Frequency: 20–20000 Hz (default 1000 Hz), with a logarithmic slider and exact numeric input.
• Volume: 0–100% (default 50%).
• Waveform: Square (default), Sine, Triangle, Sawtooth.
• Mute: Forces mute when checked without affecting wiring or other settings.
• Preview: Click "Preview" to audition the current frequency, waveform, and volume at any time.`
});
