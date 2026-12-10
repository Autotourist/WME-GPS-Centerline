# WME GPS Centerline

[English](#english) | [Русский](#русский)

---

<a name="english"></a>
## 🇬🇧 English

**WME GPS Centerline** is a userscript for the Waze Map Editor (WME) that analyzes Waze GPS point tiles and draws smooth, striped centerlines along the densest traffic streams for selected segments or all visible roads on the screen.

> ⚠️ **Important Disclaimer:**
> * This script is intended **exclusively** to assist map editors with accurate segment placement for better navigation in the Waze app.
> * All lines are generated **strictly from Waze GPS point data** (color-coded directional arrows).
> * On roads with **insufficient GPS points** (low traffic, new roads, or GPS signal reflections in dense urban areas), the generated line may be inaccurate or shifted. In such cases, **always rely on satellite or aerial imagery** instead.

---

### ✨ Key Features & Advantages

* **Two Operating Modes:** Build centerlines for manually selected segment chains or scan all visible drivable roads on the screen with a single click.
* **Real-Time Mode Switching:** Both **"Two lines"** and **"Averaged"** geometries are computed and cached under the hood, allowing instant switching without re-downloading tiles.
* **Loop-Aware Roundabout Processing:** Roundabouts are automatically grouped into closed loops and smoothed cyclically (seamlessly) to preserve their true circular or oval shape. Connected ramps and roads are smoothly snapped to the generated roundabout outline (within 20 m).
* **Smart Intersection Snapping:** In Auto-scan mode, endpoints of one-way and averaged lines meeting at the same WME node are smoothly blended into a single intersection point (within 6.5 m, blended over 18 m) without distorting two-line two-way roads or roundabouts.
* **Realistic Road Geometry:** Built-in median filtering, Gaussian smoothing, Chaikin corner smoothing, Douglas–Peucker simplification, and a **minimum turning radius filter (≥ 4.5 m)** eliminate unnatural kinks and zigzags.
* **Doubtful Line Detection:** Automatically flags segments with low GPS coverage (< 35%), fewer than 2 valid slices, or low average peak density (< 5 pixels). Doubtful lines can be hidden or displayed as semi-transparent dashed lines in real time, and they are excluded from intersection snapping so they never distort accurate roads.
* **Anti-Ban & Rate-Limit Protection:** Uses a throttled request queue (max 2 concurrent requests with random 120–180 ms delays), in-memory tile caching (up to 200 tiles), and automatic tile-count normalization (max 36 tiles per run) to prevent Waze `429 Too Many Requests` errors.
* **Persistent Settings & Bilingual UI:** All settings are automatically saved to `localStorage`. The interface automatically adapts to Russian or English based on your browser language.

---

### 🎛️ Interface, Buttons & Settings

#### Sliders
* **Search corridor (`3–40 m`, default `10 m`):** Maximum lateral distance to the left and right of the WME segment where the script searches for GPS points.
* **Smoothing (`5–50 m`, default `50 m`):** Longitudinal smoothing window along the road. Higher values produce straighter, cleaner lines; lower values follow tight curves more closely.
* **Line width (`2–12 px`, default `9 px`):** Visual thickness of the rendered lines and directional arrows. Updates in **real time** without recalculation.

#### Two-Way Roads Toggle
* **Two lines (blue/white with arrows):** Draws separate directional lines for each traffic flow.
* **Averaged (orange-red/white, no arrows):** Draws a single centerline averaged between both opposing traffic flows.
* *Switches instantly in real time after lines are built.*

#### Action Buttons & Checkboxes
* **Build:** Analyzes and draws centerlines for the currently selected segment(s). Automatically chains connected segments and detects closed loops (roundabouts).
* **Clear:** Removes all drawn lines from the map and clears the current geometry cache.
* **Auto-scan screen:** Scans all visible drivable roads on the screen (requires **zoom ≥ 18**). Both **Build** and **Auto-scan** buttons are visually and functionally disabled while processing.
* **Include dirt, private & parking:** When unchecked (default), Auto-scan processes only main roads (Streets `1`, Primary Streets `2`, Freeways `3`, Ramps `4`, Major Highways `6`, Minor Highways `7`). When checked, it also includes Off-road/Dirt (`8`), Private Roads (`17`), Parking Lot Roads (`20`), and Narrow Streets (`22`).
* **Show doubtful lines:** Toggles the visibility of low-confidence lines (rendered as semi-transparent dashed lines) in **real time**.

#### GPS Color Calibration (Advanced)
* **Hue offset (`0–355°`, default `0°`):** Shifts the expected GPS color-wheel angle if Waze changes its GPS arrow color mapping.
* **Hue tolerance (`±15–60°`, default `35°`):** Allowed color deviation when matching GPS arrows to a segment's azimuth.
* **Invert color wheel:** Reverses the direction of the Hue-to-azimuth mapping.

---

### 🎯 Recommended Settings for Best Results

* **Dense city streets & parallel roads:** Set **Search corridor** to `3–6 m` so the script doesn't accidentally grab GPS points from neighboring lanes, service roads, or parking lots.
* **Misaligned highways / rural roads:** Increase **Search corridor** to `15–25 m` and keep **Smoothing** at `40–50 m` to capture the real traffic stream and get a smooth highway curve.
* **Winding streets & tight turns:** Lower **Smoothing** to `10–25 m` so the line doesn't cut corners.
* **Two-way roads:** Use **Averaged** mode to find the exact road centerline for single-segment two-way streets; switch to **Two lines** to check whether a road is physically divided or to inspect lane separation.
* **Low-traffic areas:** Keep **Show doubtful lines** unchecked to avoid visual noise from sparse GPS tracks, and verify those segments against aerial imagery.

---

### ⚠️ Limitations

* **GPS Layer Dependency:** The script reads Waze's rendered GPS tiles (`tile.png`). Enable the GPS layer in WME and pan the map slightly if the script asks you to detect the regional tile server URL.
* **Urban Canyons (Multipath):** Near tall buildings, GPS signals can bounce off walls, shifting the entire GPS stream by several meters.
* **Auto-scan Zoom Limit:** Auto-scan works at **zoom 18 and higher**. On very large/high-resolution monitors, the script automatically lowers the fetched tile zoom (down to 17) or limits scanning to the 36 central tiles to stay within safe request limits.

---

### 🛠️ Technical Details & Dependencies

* **No external third-party libraries required** — pure Vanilla JavaScript (ES6+).
* **WME APIs:** Uses built-in `OpenLayers` (vector layers & geometries), `W.userscripts` (sidebar tab), `W.model`, and `W.selectionManager`.
* **Userscript Manager APIs:** Requires `GM_xmlhttpRequest` (compatible with Tampermonkey / Violentmonkey) with `@connect waze.com` to fetch GPS tile blobs.
* **Browser APIs:** HTML5 `Canvas 2D` (pixel HSV analysis), `PerformanceObserver` (automatic regional GPS tile URL detection), and `localStorage` (settings persistence).

---

### 📄 License & Author

* **Author:** [Autotourist](https://github.com/Autotourist)
* **Version:** `2026.12.10.4`
* **License:** [GNU General Public License v3.0 or later (GPL-3.0-or-later)](https://www.gnu.org/licenses/gpl-3.0.html)

---
---

<a name="русский"></a>
## 🇷🇺 Русский

**WME GPS Centerline** — это пользовательский скрипт для Waze Map Editor (WME), который анализирует тайлы точек GPS в Waze и строит плавные полосатые осевые линии вдоль наиболее плотных потоков движения для выделенных сегментов или всех видимых дорог на экране.

> ⚠️ **Важное предупреждение:**
> * Скрипт предназначен **исключительно** для помощи редакторам в точном расположении сегментов на карте ради более качественной навигации в приложении Waze.
> * Все линии строятся **исключительно по точкам GPS** (цветным направленным стрелкам Waze).
> * При **недостаточном количестве меток GPS** (мало проездов, новая дорога или переотражение сигнала от высоких зданий) линия может отображаться неточно или со смещением. В таких случаях **всегда ориентируйтесь на спутниковую или аэросъёмку**.

---

### ✨ Преимущества и особенности

* **Два режима работы:** построение по выделенной цепочке сегментов или автоматическое сканирование всех видимых проезжих дорог на экране одной кнопкой.
* **Переключение режимов в реальном времени:** оба варианта геометрии (**«Две линии»** и **«Усреднённая»**) рассчитываются и кэшируются сразу — переключение происходит мгновенно без повторной загрузки тайлов.
* **Корректная работа с круговыми движениями:** сегменты одного кольца автоматически собираются в единый замкнутый контур с циклическим сглаживанием (без швов), сохраняя реальную форму круга или овала. Примыкающие съезды плавно подтягиваются к контуру нарисованного кольца (в радиусе до 20 м).
* **Умная стыковка перекрёстков:** в режиме авто-скана концы односторонних и усреднённых линий, сходящихся в одном узле WME, плавно сводятся в общую точку перекрёстка (в радиусе до 6.5 м с плавным переходом на 18 м) без деформации двусторонних дорог в режиме двух линий и колец.
* **Реалистичная геометрия дорог:** медианный фильтр, гауссово сглаживание, сглаживание углов Чайкина, упрощение Дугласа — Пекера и **контроль минимального радиуса поворота (≥ 4.5 м)** исключают неестественные заломы и зигзаги.
* **Определение сомнительных линий:** скрипт автоматически помечает участки с низким покрытием точками GPS (< 35%), менее чем 2 валидными срезами или слабой средней плотностью потока (< 5 пикселей). Их можно скрывать или отображать полупрозрачным пунктиром в реальном времени, при этом они исключены из стыковки перекрёстков, чтобы не искажать соседние точные дороги.
* **Защита от бана и лимитов Waze:** щадящая очередь загрузки (не более 2 параллельных запросов со случайной паузой 120–180 мс), кэширование тайлов в памяти (до 200 шт.) и автоматическая нормализация числа тайлов (не более 36 за запуск) защищают от ошибки `429 Too Many Requests`.
* **Сохранение настроек и двуязычность:** все параметры сохраняются в `localStorage`. Язык интерфейса (RU / EN) выбирается автоматически по языку браузера.

---

### 🎛️ Описание кнопок и настроек

#### Ползунки
* **Коридор поиска (`3–40 м`, по умолчанию `10 м`):** максимальное расстояние влево и вправо от сегмента WME, в пределах которого скрипт ищет точки GPS.
* **Сглаживание (`5–50 м`, по умолчанию `50 м`):** окно продольного сглаживания вдоль дороги. Большие значения делают линию более ровной, малые — точнее повторяют крутые изгибы.
* **Толщина линий (`2–12 px`, по умолчанию `9 px`):** визуальная толщина линий и стрелок. Применяется **в реальном времени** без пересчёта.

#### Переключатель «Двусторонние дороги»
* **Две линии (сине-белые со стрелками):** строит отдельные линии для каждого направления движения.
* **Усреднённая (оранжево-белая, без стрелок):** строит одну общую ось посередине между встречными потоками.
* *Переключается мгновенно в реальном времени.*

#### Кнопки и галочки
* **Построить:** анализирует и строит линии для выбранных сегментов. Автоматически выстраивает последовательные цепочки и распознаёт замкнутые кольца.
* **Очистить:** удаляет все построенные линии с карты и очищает кэш текущей геометрии.
* **Авто-скан экрана:** сканирует все видимые на экране проезжие дороги (работает при **зуме ≥ 18**). Во время работы кнопки **«Построить»** и **«Авто-скан экрана»** блокируются визуально и для нажатий.
* **Вкл. грунтовки, частные и парковки:** при выключенной галочке (по умолчанию) авто-скан берёт только основные дороги (улицы `1`, главные улицы `2`, автомагистрали `3`, съезды `4`, шоссе `6`, `7`). При включении добавляются грунтовки (`8`), частные дороги (`17`), стояночные сегменты (`20`) и узкие улицы (`22`).
* **Показывать сомнительные линии:** включает или отключает отображение неточных линий (полупрозрачный пунктир) **в реальном времени**.

#### Калибровка цвета GPS (дополнительно)
* **Сдвиг Hue (`0–355°`, по умолчанию `0°`):** сдвиг цветового круга на случай изменения цветовой схемы стрелок GPS в Waze.
* **Допуск Hue (`±15–60°`, по умолчанию `35°`):** допустимое отклонение оттенка пикселя от расчётного азимута сегмента.
* **Инвертировать круг цветов:** меняет направление отсчёта углов цветового круга.

---

### 🎯 Как настраивать для наилучших результатов

* **Плотная городская застройка и параллельные улицы:** ставьте **Коридор поиска** `3–6 м`, чтобы скрипт не захватывал точки GPS с соседних полос, дублёров или парковок.
* **Смещённые трассы и загородные дороги:** увеличивайте **Коридор поиска** до `15–25 м`, а **Сглаживание** держите на `40–50 м` — так линии получатся максимально плавными и ровными.
* **Извилистые улицы и серпантины:** уменьшайте **Сглаживание** до `10–25 м`, чтобы линия не «срезала» повороты.
* **Двусторонние дороги:** используйте режим **«Усреднённая»**, чтобы точно выставить ось обычной двусторонней улицы, и переключайтесь на **«Две линии»**, чтобы проверить, не разделены ли потоки физически.
* **Малозагруженные районы:** держите галочку **«Показывать сомнительные линии»** выключенной, чтобы не отвлекаться на шум от единичных проездов, а такие участки проверяйте по спутнику.

---

### ⚠️ Ограничения

* **Зависимость от тайлов GPS:** скрипт работает с растровыми тайлами GPS Waze (`tile.png`). Если сервер тайлов не определился автоматически, включите слой GPS в WME и слегка сдвиньте карту.
* **«Городские каньоны»:** вблизи высоких зданий сигнал GPS переотражается от стен, из-за чего весь поток точек может систематически смещаться на несколько метров в сторону.
* **Ограничение по зуму в авто-скане:** авто-скан доступен с **18 зума и выше**. На мониторах с очень высоким разрешением скрипт автоматически снижает зум скачиваемых тайлов (до 17) или ограничивает область 36 центральными тайлами, чтобы не превышать безопасный лимит запросов.

---

### 🛠️ Используемые технологии и API

* **Без сторонних библиотек** — чистый JavaScript (ES6+).
* **API WME:** встроенный `OpenLayers` (векторные слои и геометрия), `W.userscripts` (вкладка в боковой панели), `W.model`, `W.selectionManager`.
* **API менеджера скриптов:** `GM_xmlhttpRequest` (Tampermonkey / Violentmonkey) с разрешением `@connect waze.com` для загрузки тайлов GPS.
* **Браузерные API:** HTML5 `Canvas 2D` (попиксельный анализ в HSV), `PerformanceObserver` (автоопределение регионального URL тайлов GPS) и `localStorage` (сохранение настроек).

---

### 📄 Лицензия и автор

* **Автор:** [Autotourist](https://github.com/Autotourist)
* **Версия:** `2026.12.10.4`
* **Лицензия:** [GNU General Public License v3.0 или выше (GPL-3.0-or-later)](https://www.gnu.org/licenses/gpl-3.0.html)