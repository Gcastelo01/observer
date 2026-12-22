# observer

Detector de câmeras escondidas com ESP32-S3 Super Mini e um tablet Android. En Taro Adun!

A placa escuta quanto cada aparelho Wi-Fi transmite. A tela do tablet pisca em uma ordem sorteada. Se o tráfego de um aparelho acompanha a luz, ele provavelmente está vendo a tela.

**O que já foi testado:** a escuta funcionou na placa real, com lâmpadas smart. Ainda falta testar com uma câmera de verdade.

## 1. Gravar a placa

O repositório é um projeto PlatformIO.

1. No VS Code, instale a extensão **PlatformIO IDE**.
2. Clone o repositório e abra a pasta raiz, onde está o `platformio.ini`.
3. Clique em **Build** (✓) na barra inferior. A primeira vez baixa as ferramentas e demora.
4. Ligue a placa e clique em **Upload** (→). Se ela não aparecer, segure BOOT, aperte RESET e solte BOOT.
5. Feche o monitor serial antes de abrir o painel.

Pelo terminal: `pio run -t upload`.

O `platformio.ini` usa a plataforma [pioarduino](https://github.com/pioarduino/platform-espressif32), porque a oficial parou no Arduino 2.x e o firmware usa o 3.3.0. A versão está fixada.

Quem já usa o firmware 1.0 precisa gravar o 1.1 para apagar a luz colorida da placa.

### Luzes da placa

- **Luz colorida (GPIO 48):** fica apagada, menos na aba Localizar. Lá ela vai do azul ao vermelho conforme o sinal aumenta.
- **Luz azul:** pertence ao carregador de bateria, não ao ESP32, então o firmware não a controla. Sem bateria ligada, ela pode ficar acesa ou piscando. Cubra com fita isolante.

## 2. Testar no computador

Abra `painel/painel.html` no Chrome ou no Edge e toque em **Conectar placa**. O botão **Demonstração** mostra tudo com dados inventados, sem a placa.

## 3. Instalar no tablet

1. Baixe `observer.apk` no tablet, abra e autorize a instalação.
2. Se o Android bloquear por ser de desenvolvedor não verificado, instale pelo computador: ative a Depuração USB no tablet e rode `adb install observer.apk`.
3. Ligue a placa no tablet com um cabo USB-C que transmita dados e aceite o acesso. Se a placa não acender com cabo C para C, use um adaptador OTG com cabo USB-A.

## 4. Ensaiar em casa

1. Deixe um celular velho transmitindo com um aplicativo de câmera IP, no Wi-Fi de **2,4 GHz**, e assista ao vídeo em outro aparelho.
2. Em **Radar**, espere uns 2 minutos. O celular deve aparecer enviando muito.
3. Em **Testes**, no escuro, faça o de **Luz** pelo menos 3 vezes, com a tela virada para a câmera. O painel soma as rodadas. Depois faça o de **Movimento**, com a placa e o tablet parados em um móvel.
4. Ainda em **Testes**, faça o **Controle**. Ninguém deve reagir.
5. Cubra a câmera e use **Localizar > Testar com o objeto coberto**. A reação deve sumir.
6. Repita com a câmera em outro cômodo, para conhecer o alcance e os erros do kit.

## O que ele não vê

| Câmera | O que ajuda |
|---|---|
| Wi-Fi de 5 GHz | Só a busca na rede, se estiver na mesma rede e sem isolamento |
| Cartão SD, desligada ou com fio | Só a busca visual, na aba Olhar |
| Vídeo em ritmo constante, ou que só transmite de vez em quando | O teste de luz pode falhar. Use as outras abas |
| Wi-Fi 6 ou transmissão com várias antenas | A placa pode não conseguir medir |

Nenhum resultado prova que um lugar não tem câmera.

## VL53L0X (opcional, experimental)

VIN no 3V3, GND no GND, SDA no GPIO 8 e SCL no GPIO 9. O sensor mede luz perto de 940 nm, então dificilmente percebe iluminadores de 850 nm. Teste com um controle remoto apontado para ele.

## Privacidade

O firmware não decifra tráfego, não derruba conexões e não tenta senhas em nenhum aparelho. A senha do Wi-Fi fica só na memória da placa.

## Alterar

- Firmware: `src/main.cpp`.
- Painel: edite `painel/src/` e rode `python3 painel/src/montar.py`.
- Aplicativo: `app-android/montar.sh`, no Ubuntu.
- `chave.jks` assina o aplicativo e não vai para o repositório.

## Código de terceiros

- `VL53L0X.cpp` e `VL53L0X.h`: Pololu, licença em `lib/VL53L0X/LICENCA-VL53L0X-Pololu.txt`.
- `painel/src/fabricantes.txt`: gerado a partir do pacote npm `oui-data` 2.1.85, licença em `painel/src/LICENCA-oui-data.txt`.

---
Projeto pessoal de fã, com arte própria inspirada no Observer de StarCraft. Sem vínculo com a Blizzard Entertainment.
