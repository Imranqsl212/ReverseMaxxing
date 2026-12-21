[![ReverseMaxxing](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)

**ReverseMaxxing é um laboratório offline para entender como um programa em C é compilado.** Mude a cor de um pixel, faça sua previsão e acompanhe o cálculo do código-fonte até a representação intermediária do LLVM.

[**Experimentar o Pixel Lab →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html) · [Baixar o código-fonte](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [Documentação em inglês](docs/README.md)

[English](README.md) · [Русский](README.ru.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md) · Português · [日本語](README.ja.md)

[![O Pixel Lab confere o valor 158, compara a imagem colorida com a versão em cinza e destaca o cálculo do canal verde no LLVM IR](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

## Por que duas cores produzem o mesmo tom de cinza?

1. Na interface em inglês, selecione **Sky**, ajuste **Green** para **131** e digite **158** como previsão. Clique em **Check**.
2. Clique em **Compare**. O valor do canal verde passa para **132**. Digite **158** novamente. Clique em **Check**.
3. Selecione **First change**. A contribuição do verde aumenta de 786 para 792.

Na divisão inteira por 10, tanto 1581 quanto 1587 resultam em 158. O navegador calcula os dois resultados. Apenas o primeiro coincide com uma execução registrada do programa em C.

[Compartilhar o desafio](https://imranqsl212.github.io/ReverseMaxxing/#challenge) · [Mais exemplos](examples/README.md) · [C](shared/lessons/pixel.c) · [LLVM IR](docs/PLAYGROUND.md)

## Uso offline

Descompacte o ZIP do código-fonte e abra `docs/demo/index.html` no navegador. A demonstração dispensa servidor, cadastro, chave de API e envio de arquivos. A interface está disponível em inglês e russo.

| ReverseMaxxing | Recursos |
| --- | --- |
| **Pixel Lab** | Experimente dois filtros e explore o grafo de chamadas do exemplo do recibo. |
| **Reader** | Resolva 18 exercícios em seis aulas, salve o progresso, examine arquivos e faça anotações no navegador local. |
| **Studio** | Compare os resultados com o código C. Se quiser, peça explicações a um modelo de IA. A versão de avaliação exige um Mac com Apple Silicon, macOS 14 ou posterior e [componentes adicionais](docs/BUILD.md). |

**Compilar o Reader.** Instale Go 1.26.4 e Python 3.12 ou posterior. Na raiz do projeto, execute `python3 portable/release_test.py` no macOS ou Linux, ou `python portable/release_test.py` no Windows. Extraia o ZIP de `build/portable/` para uma pasta nova e execute `./ReverseMaxxing` ou `ReverseMaxxing.exe`. Confira os [testes para x64 e ARM64](docs/PLATFORMS.md). O pacote de código-fonte vem sem aplicativos de desktop pré-compilados.

**Privacidade.** Mantenha o endereço da sessão do Reader em sigilo. O Studio inicia em modo local. Confira o conteúdo e o destinatário antes de consultar um modelo. Projetos exportados podem conter os arquivos originais. [↗](PRIVACY.md)

<details>
<summary>Desempenho do grafo</summary>

Em um Apple M1 com Node.js 26.10.0, a mediana de 21 medições foi de 15,30 ms para indexar uma cadeia de 10 mil funções e de 1,04 ms para encontrar o caminho completo. O teste mede operações em memória e exclui o desenho do grafo e a análise de arquivos. Para repetir o teste, execute `node tools/benchmark.mjs`. [↗](docs/BENCHMARKS.md#call-map)
</details>

[Planos](ROADMAP.md) · [Como contribuir](CONTRIBUTING.md) · [Relatar um problema](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [Créditos e licenças](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)
