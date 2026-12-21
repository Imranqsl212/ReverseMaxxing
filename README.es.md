[![ReverseMaxxing](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)

**ReverseMaxxing es un laboratorio sin conexión para aprender cómo se compila un programa en C.** Cambia el color de un píxel, anticipa el resultado y sigue el cálculo desde el código fuente hasta la representación intermedia de LLVM.

[**Probar Pixel Lab →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html) · [Descargar el código fuente](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [Documentación en inglés](docs/README.md)

[English](README.md) · [Русский](README.ru.md) · [简体中文](README.zh-CN.md) · Español · [Português](README.pt.md) · [日本語](README.ja.md)

[![Pixel Lab comprueba el valor 158, compara la imagen en color y en gris y resalta el cálculo del canal verde en LLVM IR](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

## ¿Por qué dos colores dan el mismo tono de gris?

1. En la interfaz en inglés, selecciona **Sky**, ajusta **Green** a **131** y escribe **158** como predicción. Pulsa **Check**.
2. Pulsa **Compare**. El canal verde pasa a **132**. Vuelve a escribir **158**. Pulsa **Check**.
3. Elige **First change**. El aporte del verde aumenta de 786 a 792.

Al dividir 1581 y 1587 entre 10 con división entera, ambos cocientes son 158. El navegador calcula ambos resultados. Solo el primero coincide con una ejecución registrada del programa en C.

[Compartir el reto](https://imranqsl212.github.io/ReverseMaxxing/#challenge) · [Más ejemplos](examples/README.md) · [C](shared/lessons/pixel.c) · [LLVM IR](docs/PLAYGROUND.md)

## Uso sin conexión

Descomprime el ZIP del código fuente y abre `docs/demo/index.html` en el navegador. La demo funciona sin servidor, cuenta ni clave de API. No tienes que subir archivos. La interfaz está en inglés y ruso.

| ReverseMaxxing | Qué puedes hacer |
| --- | --- |
| **Pixel Lab** | Probar dos filtros y consultar el grafo de llamadas del ejemplo del recibo. |
| **Reader** | Completar 18 ejercicios en seis lecciones, guardar el progreso, consultar archivos y tomar notas en un navegador local. |
| **Studio** | Comparar resultados con el código C y pedir explicaciones a un modelo de IA opcional. La versión de evaluación requiere un Mac con chip de Apple, macOS 14 o posterior y [componentes adicionales](docs/BUILD.md). |

**Compilar Reader.** Instala Go 1.26.4 y Python 3.12 o posterior. Desde la raíz del proyecto, ejecuta `python3 portable/release_test.py` en macOS o Linux, o `python portable/release_test.py` en Windows. Extrae el ZIP de `build/portable/` en una carpeta nueva y ejecuta `./ReverseMaxxing` o `ReverseMaxxing.exe`. Consulta las [pruebas para x64 y ARM64](docs/PLATFORMS.md). El código fuente se distribuye sin aplicaciones de escritorio precompiladas.

**Privacidad.** No compartas la dirección de sesión de Reader. Studio empieza en modo local. Antes de consultar un modelo, revisa el contenido y el destinatario. Un proyecto exportado puede incluir los archivos originales. [↗](PRIVACY.md)

<details>
<summary>Rendimiento del grafo</summary>

En un Apple M1 con Node.js 26.10.0, la mediana de 21 mediciones fue de 15,30 ms para indexar una cadena de 10 000 funciones y de 1,04 ms para encontrar la ruta completa. La prueba mide operaciones en memoria y excluye el dibujo del grafo y el análisis de archivos. Para repetirla, ejecuta `node tools/benchmark.mjs`. [↗](docs/BENCHMARKS.md#call-map)
</details>

[Hoja de ruta](ROADMAP.md) · [Contribuir](CONTRIBUTING.md) · [Informar de un problema](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [Créditos y licencias](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)
