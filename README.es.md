# ReverseMaxxing

**Al introducir 9 píxeles, dos versiones del mismo programa devuelven 6 y 7. Con 11 píxeles, ambas devuelven 8.**

[Abrir la demostración local](docs/width/index.html) · [Comprobar los resultados en C](docs/width/VERIFY.md) · [Captura](docs/width/share.png) · [Límites de la prueba](docs/WIDTH_BENCH.md)

Abre `docs/width/index.html` desde esta copia del proyecto. Funciona sin conexión en inglés y ruso, sin instalar Java ni subir archivos. Ghidra generó el High P-code y Studio 23 extrajo los cálculos. El navegador dibuja las miniaturas a partir de los valores registrados y comprueba las operaciones.

[![La columna adicional desaparece al pasar de 9 a 11 píxeles.](assets/width-preview.gif)](docs/width/index.html)

[English](README.md) · [Русский](README.ru.md) · [简体中文](README.zh-CN.md) · Español · [Português](README.pt.md) · [日本語](README.ja.md)

**Studio 23 es una versión preliminar local para Mac con Apple Silicon.** Los instaladores de abajo corresponden a la compilación 21. La primera descarga de dependencias ocupa aproximadamente 734 MB en Windows, 749 MB en Linux y 887 MB en macOS.

[**Descargar Studio**](#descargar-studio) · [**Descargar Reader**](#descargar-reader) · [**Explorar el grafo de llamadas →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en) · [Descargar el código fuente de la rama pública main](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [Documentación en inglés](docs/README.md)

**ReverseMaxxing es una herramienta local de ingeniería inversa para archivos PE, ELF y Mach-O.** Examina funciones en ensamblador y pseudocódigo, sigue las llamadas y vincula tus notas a direcciones concretas.

## Descargar Studio

**Studio Next · Compilación 21 · Versión preliminar** permite comparar dos compilaciones, explorar el grafo de flujo de control, los tipos y las estructuras, y crear [informes personalizados](docs/EXTENSIONS.md). Elige **Review** en una fila para guardar ambas ubicaciones, tu observación y tu decisión.

[![Descargar Studio Next para Windows x64 (ZIP)](assets/studio-next-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-windows-x86_64.zip) [![Descargar Studio Next para macOS Apple Silicon (ZIP)](assets/studio-next-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-macos-arm64.zip) [![Descargar Studio Next para Linux x64 (tar.gz)](assets/studio-next-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz)

[Notas de la versión](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) · [Código fuente de la compilación 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip)

Extrae el archivo y ejecuta el programa de tu plataforma. La primera vez, Studio descarga y verifica hasta 900 MB de dependencias. Reserva 5 GiB de espacio libre. No necesitas herramientas de desarrollo. Después podrás analizar archivos sin conexión. El instalador reintenta las descargas interrumpidas y las reanuda si el servidor lo permite.

- **Windows x64** · `ReverseMaxxing-Studio.exe` abre una pestaña local del navegador. Esta compilación experimental no está firmada y aún no se ha ejecutado en Windows.
- **macOS 14+ · Apple Silicon** · `ReverseMaxxing Studio.app` abre una ventana nativa. La aplicación tiene una firma local y no cuenta con la certificación de Apple.
- **Linux x64** · `./ReverseMaxxing-Studio` abre una pestaña local del navegador. El servicio se ha probado en Debian 12 con emulación x86-64. La interfaz de escritorio de Linux aún no se ha verificado.

## Descargar Reader

**Reader 2.0.0 RC 2 · Compilación 21** es una versión candidata sin firma verificada del editor. Elige el ZIP para tu sistema operativo y procesador.

Las versiones de Reader RC 2 para Windows, Linux y Mac con Intel son experimentales. Se comprobó la ejecución en Apple Silicon, la versión para Intel mediante Rosetta y el servicio en Debian. Los archivos para Windows se inspeccionaron sin ejecutarlos. [La prueba en seis plataformas](docs/DOWNLOADS.md) corresponde a RC 1.

[![Descargar Reader para Windows x64 (ZIP)](assets/download-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-x64.zip) [![Descargar Reader para macOS Apple Silicon (ZIP)](assets/download-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-arm64.zip) [![Descargar Reader para Linux x64 (ZIP)](assets/download-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-x64.zip)<br>
[![Descargar Reader para Windows ARM64 (ZIP)](assets/download-windows-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-arm64.zip) [![Descargar Reader para macOS Intel (ZIP)](assets/download-macos-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-x64.zip) [![Descargar Reader para Linux ARM64 (ZIP)](assets/download-linux-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-arm64.zip)

[Notas de la versión](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) · [Verificar el ZIP](docs/DOWNLOADS.md#verify-before-opening) · [Código fuente de Reader](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) · [Sitio sin conexión](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip)

Extrae el ZIP en una carpeta nueva. En Windows, abre `ReverseMaxxing.exe`. En macOS o Linux, ejecuta `./ReverseMaxxing` desde esa carpeta. Reader se abre en el navegador y se ejecuta en tu equipo.

> **[Revisa dos compilaciones sin conexión](docs/REVIEWS.md).** Comprueba la vista previa del JSON en Studio antes de compartirlo. Un colega puede abrirlo en Reader, verificar los hashes de sus copias locales y guardar una respuesta. Elige **Import feedback** en Studio para consultarla junto a tu explicación.

## Elige una edición

**Studio** · Análisis estático con Ghidra y LIEF, desensamblado, descompilación, grafo de llamadas e IA opcional. [↗](docs/BUILD.md)

**Reader** · En Windows, Linux y macOS puedes examinar cabeceras, secciones y símbolos, marcar direcciones e intercambiar notas. Reader no incluye un descompilador. [↗](docs/PLATFORMS.md)

Abre una copia del ejecutable de Reader en el propio Reader. Selecciona una sección y añade una nota. Guarda el manifiesto para compartir anotaciones sin incluir los bytes del archivo. El navegador permite explorar un grafo de ejemplo sin instalar nada.

**Compilar Reader.** Instala Go 1.26.4 y Python 3.12 o posterior. Desde la raíz del proyecto, ejecuta `python3 portable/release_test.py` en macOS o Linux, o `python portable/release_test.py` en Windows. El ZIP se genera en `build/portable/`. Consulta las [pruebas para x64 y ARM64](docs/PLATFORMS.md).

**Privacidad.** No compartas los enlaces de sesión de Reader ni de Studio. Studio empieza en modo local. Antes de consultar un modelo, revisa el contenido y el destinatario. Un proyecto exportado puede incluir los archivos originales. [↗](PRIVACY.md)

[![Funciones, pseudocódigo, comparación con el código C original y desensamblado en Studio](assets/studio.gif)](assets/studio.png)

<details>
<summary><strong>Ejemplo adicional en el navegador · Pixel Lab</strong></summary>

[**Probar Pixel Lab →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html)

[![Pixel Lab comprueba el valor 158, compara la imagen en color y en gris y resalta el cálculo del canal verde en LLVM IR](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

## ¿Por qué dos colores dan el mismo tono de gris?

1. En la interfaz en inglés, selecciona **Sky**, ajusta **Green** a **131** y escribe **158** como predicción. Pulsa **Check**.
2. Pulsa **Compare**. El canal verde pasa a **132**. Vuelve a escribir **158**. Pulsa **Check**.
3. Elige **First change**. El aporte del verde aumenta de 786 a 792.

Al dividir 1581 y 1587 entre 10 con división entera, ambos cocientes son 158. El navegador calcula ambos resultados. Solo el primero coincide con una ejecución registrada del programa en C.

[Compartir el reto](https://imranqsl212.github.io/ReverseMaxxing/#challenge) · [Más ejemplos](examples/README.md) · [C](shared/lessons/pixel.c) · [LLVM IR](docs/PLAYGROUND.md)

## Uso sin conexión

Descomprime el ZIP del código fuente y abre `docs/demo/index.html` en el navegador. La demo funciona sin servidor, cuenta ni clave de API. No tienes que subir archivos. La interfaz está en inglés y ruso.
</details>

<details>
<summary>Rendimiento del grafo</summary>

En un Apple M1 con Node.js 26.10.0, la mediana de 21 mediciones fue de 15,30 ms para indexar una cadena de 10 000 funciones y de 1,04 ms para encontrar la ruta completa. La prueba mide operaciones en memoria y excluye el dibujo del grafo y el análisis de archivos. Para repetirla, ejecuta `node tools/benchmark.mjs`. [↗](docs/BENCHMARKS.md#call-map)
</details>

[Hoja de ruta](ROADMAP.md) · [Contribuir](CONTRIBUTING.md) · [Informar de un problema](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [Créditos y licencias](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)

[![ReverseMaxxing](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)
