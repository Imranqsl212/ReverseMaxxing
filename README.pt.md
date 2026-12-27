# ReverseMaxxing

**Com uma entrada de 9 pixels, duas versões do mesmo programa retornam 6 e 7. Com 11 pixels, ambas retornam 8.**

[Abrir a demonstração local](docs/width/index.html) · [Verificar os resultados em C](docs/width/VERIFY.md) · [Captura de tela](docs/width/share.png) · [Limites do teste](docs/WIDTH_BENCH.md)

Abra `docs/width/index.html` nesta cópia do projeto. A página funciona offline em inglês e russo, sem instalar o Java ou enviar arquivos. O Ghidra gerou o High P-code e o Studio 23 extraiu os cálculos. O navegador desenha as miniaturas com as larguras registradas e verifica as operações.

[![A coluna extra desaparece quando a entrada passa de 9 para 11 pixels.](assets/width-preview.gif)](docs/width/index.html)

[English](README.md) · [Русский](README.ru.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md) · Português · [日本語](README.ja.md)

**O Studio 23 é uma versão preliminar local para Mac com Apple Silicon.** Os instaladores abaixo são da compilação 21. O primeiro download de dependências ocupa cerca de 734 MB no Windows, 749 MB no Linux e 887 MB no macOS.

[**Baixar o Studio**](#baixar-o-studio) · [**Baixar o Reader**](#baixar-o-reader) · [**Explorar o grafo de chamadas →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en) · [Baixar o código-fonte da branch pública main](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [Documentação em inglês](docs/README.md)

**ReverseMaxxing é uma ferramenta local de engenharia reversa para arquivos PE, ELF e Mach-O.** Examine funções em assembly e pseudocódigo, acompanhe chamadas e associe anotações a endereços específicos.

## Baixar o Studio

**Studio Next · Compilação 21 · Versão preliminar** permite comparar duas compilações, explorar o grafo de fluxo de controle, os tipos e as estruturas e criar [relatórios personalizados](docs/EXTENSIONS.md). Selecione **Review** em uma linha para registrar os dois locais, sua observação e sua decisão.

[![Baixar o Studio Next para Windows x64 (ZIP)](assets/studio-next-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-windows-x86_64.zip) [![Baixar o Studio Next para macOS Apple Silicon (ZIP)](assets/studio-next-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-macos-arm64.zip) [![Baixar o Studio Next para Linux x64 (tar.gz)](assets/studio-next-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz)

[Notas da versão](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) · [Código-fonte da compilação 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip)

Extraia o arquivo e abra o programa da sua plataforma. Na primeira execução, o Studio baixa e verifica até 900 MB de dependências. Reserve 5 GiB de espaço livre. A instalação dispensa ferramentas de desenvolvimento. Depois, a análise local funciona sem internet. O instalador tenta baixar novamente os arquivos interrompidos e retoma a transferência se o servidor permitir.

- **Windows x64** · `ReverseMaxxing-Studio.exe` abre uma aba local no navegador. Esta compilação experimental não tem assinatura e ainda não foi executada no Windows.
- **macOS 14+ · Apple Silicon** · `ReverseMaxxing Studio.app` abre uma janela nativa. O aplicativo tem assinatura local e não passou pela autenticação da Apple.
- **Linux x64** · `./ReverseMaxxing-Studio` abre uma aba local no navegador. O serviço foi testado no Debian 12 com emulação x86-64. A interface gráfica no Linux ainda não foi verificada.

## Baixar o Reader

**Reader 2.0.0 RC 2 · Compilação 21** é uma versão candidata sem assinatura verificada do fornecedor. Escolha o ZIP de acordo com seu sistema operacional e processador.

As versões do Reader RC 2 para Windows, Linux e Mac com Intel são experimentais. Os testes locais cobriram o Apple Silicon, a versão para Intel via Rosetta e o serviço no Debian. Os arquivos para Windows foram inspecionados sem execução. [O teste em seis plataformas](docs/DOWNLOADS.md) se refere à RC 1.

[![Baixar o Reader para Windows x64 (ZIP)](assets/download-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-x64.zip) [![Baixar o Reader para macOS Apple Silicon (ZIP)](assets/download-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-arm64.zip) [![Baixar o Reader para Linux x64 (ZIP)](assets/download-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-x64.zip)<br>
[![Baixar o Reader para Windows ARM64 (ZIP)](assets/download-windows-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-arm64.zip) [![Baixar o Reader para macOS Intel (ZIP)](assets/download-macos-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-x64.zip) [![Baixar o Reader para Linux ARM64 (ZIP)](assets/download-linux-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-arm64.zip)

[Notas da versão](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) · [Verificar o ZIP](docs/DOWNLOADS.md#verify-before-opening) · [Código-fonte do Reader](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) · [Site offline](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip)

Extraia o ZIP em uma pasta nova. No Windows, abra `ReverseMaxxing.exe`. No macOS ou Linux, execute `./ReverseMaxxing` nessa pasta. O Reader abre no navegador e roda no seu computador.

> **[Revise duas compilações offline](docs/REVIEWS.md).** Confira a prévia do JSON no Studio antes de compartilhá-lo. Um colega pode abrir o arquivo no Reader, conferir os hashes das cópias locais e salvar uma resposta. Selecione **Import feedback** no Studio para vê-la junto à sua explicação.

## Escolha uma edição

**Studio** · Análise estática com Ghidra e LIEF, visualização de código assembly, descompilação, grafo de chamadas e IA opcional. [↗](docs/BUILD.md)

**Reader** · No Windows, Linux e macOS, examine cabeçalhos, seções e símbolos, marque endereços e troque anotações. O Reader não inclui um descompilador. [↗](docs/PLATFORMS.md)

Abra no Reader uma cópia do próprio executável. Selecione uma seção e adicione uma nota. Salve o manifesto para compartilhar anotações sem incluir o conteúdo do arquivo. Você pode explorar um grafo de exemplo no navegador sem instalar nada.

**Compilar o Reader.** Instale Go 1.26.4 e Python 3.12 ou posterior. Na raiz do projeto, execute `python3 portable/release_test.py` no macOS ou Linux, ou `python portable/release_test.py` no Windows. O ZIP fica em `build/portable/`. Confira os [testes para x64 e ARM64](docs/PLATFORMS.md).

**Privacidade.** Mantenha os links das sessões do Reader e do Studio em sigilo. O Studio inicia em modo local. Confira o conteúdo e o destinatário antes de consultar um modelo. Projetos exportados podem conter os arquivos originais. [↗](PRIVACY.md)

[![Funções, pseudocódigo, comparação com o código C original e instruções em assembly no Studio](assets/studio.gif)](assets/studio.png)

<details>
<summary><strong>Exemplo adicional no navegador · Pixel Lab</strong></summary>

[**Experimentar o Pixel Lab →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html)

[![O Pixel Lab confere o valor 158, compara a imagem colorida com a versão em cinza e destaca o cálculo do canal verde no LLVM IR](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

## Por que duas cores produzem o mesmo tom de cinza?

1. Na interface em inglês, selecione **Sky**, ajuste **Green** para **131** e digite **158** como previsão. Clique em **Check**.
2. Clique em **Compare**. O valor do canal verde passa para **132**. Digite **158** novamente. Clique em **Check**.
3. Selecione **First change**. A contribuição do verde aumenta de 786 para 792.

Na divisão inteira por 10, tanto 1581 quanto 1587 resultam em 158. O navegador calcula os dois resultados. Apenas o primeiro coincide com uma execução registrada do programa em C.

[Compartilhar o desafio](https://imranqsl212.github.io/ReverseMaxxing/#challenge) · [Mais exemplos](examples/README.md) · [C](shared/lessons/pixel.c) · [LLVM IR](docs/PLAYGROUND.md)

## Uso offline

Descompacte o ZIP do código-fonte e abra `docs/demo/index.html` no navegador. A demonstração dispensa servidor, cadastro, chave de API e envio de arquivos. A interface está disponível em inglês e russo.
</details>

<details>
<summary>Desempenho do grafo</summary>

Em um Apple M1 com Node.js 26.10.0, a mediana de 21 medições foi de 15,30 ms para indexar uma cadeia de 10 mil funções e de 1,04 ms para encontrar o caminho completo. O teste mede operações em memória e exclui o desenho do grafo e a análise de arquivos. Para repetir o teste, execute `node tools/benchmark.mjs`. [↗](docs/BENCHMARKS.md#call-map)
</details>

[Planos](ROADMAP.md) · [Como contribuir](CONTRIBUTING.md) · [Relatar um problema](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [Créditos e licenças](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)

[![ReverseMaxxing](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)
