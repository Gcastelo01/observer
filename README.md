# observer

Detector de câmeras escondidas com ESP32-S3 Super Mini e um tablet Android. En Taro Adun!

A placa ouve os aparelhos Wi-Fi de 2,4 GHz, e o tablet ouve os Bluetooth. O **Radar** mostra quem está por perto, e **Localizar** leva até o objeto pela força do sinal. **Rede** pergunta a cada aparelho o que ele é, e **Olhar** guia a busca pela lente. Os testes mais longos ficam em **Avançado**.

**O que já foi testado:** a escuta funcionou na placa real, com lâmpadas smart e com uma câmera Wi-Fi que só transmite ao detectar pessoas. Bluetooth, tomada, encostar e presença só foram testados com dados simulados.

## 1. Gravar a placa

O repositório é um projeto PlatformIO.

1. No VS Code, instale a extensão **PlatformIO IDE**.
2. Clone o repositório e abra a pasta raiz, onde está o `platformio.ini`.
3. Clique em **Build** (✓) na barra inferior. A primeira vez baixa as ferramentas e demora.
4. Ligue a placa e clique em **Upload** (→). Se ela não aparecer, segure BOOT, aperte RESET e solte BOOT.
5. Feche o monitor serial antes de abrir o painel.

Pelo terminal: `pio run -t upload`.

O `platformio.ini` usa a plataforma [pioarduino](https://github.com/pioarduino/platform-espressif32), porque a oficial parou no Arduino 2.x e o firmware usa o 3.3.0. A versão está fixada.

Quem usa um firmware anterior ao 1.4 deve gravar o novo. Sem ele, a placa pode não perceber alguns aparelhos, como celulares. O 1.6 também ouve o momento em que um aparelho entra na rede, o que ajuda muito o teste da tomada.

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

Em **Radar**, espere uns 2 minutos antes de cada ensaio. O app usa o que ouviu ali para escolher o canal. Depois, com o vídeo ao vivo aberto, toque na câmera e em **A placa ouve ele?**. Se a resposta for não, os testes não vão funcionar com ela. Marque também **É a minha câmera de teste**.

**Câmera que só transmite ao ver alguém**

1. Feche o vídeo ao vivo no celular. Ver ao vivo faz a câmera transmitir sem parar e estraga o teste.
2. Deixe seu celular fora do cômodo ou em modo avião, e a placa e o tablet parados no cômodo.
3. Em **Avançado > Presença**, saia e entre quando ouvir três bipes. Faça 2 vezes, em um canal só.
4. Se ela reagir, faça **Avançado > Controle > Presença**: os mesmos bipes, mas você fica fora. Ela não deve reagir.
5. Em **Relatório > Dados brutos**, salve as medições. O arquivo não leva endereços nem nomes de rede ou de objetos. Anote os horários em que o aplicativo da câmera avisou.

**Câmera que transmite o tempo todo**

1. Deixe um celular velho com um aplicativo de câmera IP, no Wi-Fi de **2,4 GHz**, e assista ao vídeo em outro aparelho.
2. No escuro, use **Luz** pelo menos 3 vezes e depois **Avançado > Controle > Luz**. Ninguém deve reagir no controle.
3. Se ela reagiu à luz, escolha o aparelho em Localizar e use **Avançado > Testar com o objeto coberto**. São 3 rodadas descobertas e 3 cobertas. É uma pista, então confirme olhando o objeto.

Em **Rede**, toque em **Procurar na rede**, com o tablet no seu Wi-Fi. Compare a lista com os aparelhos que você tem em casa. Quem não disser o que é aparece como não identificado, para você conferir. Depois, repita tudo com a câmera em outro cômodo, para conhecer o alcance e os erros do kit.

**Câmera que grava ao ouvir barulho**

1. Ligue o alerta de som no aplicativo da câmera, se existir.
2. Ponha o volume do tablet no máximo, sem fone nem caixa Bluetooth. Use **Avançado > Som > Ouvir** para conferir.
3. Toque em **Iniciar**, saia e leve o celular. A tela fica parada e mostra a hora de voltar.

Os sons são imitados pelo próprio app. Uma câmera que reconhece só choro ou latido de verdade pode ignorar. Reagir mostra só que o aparelho responde a barulho, como uma caixa de som com assistente. Não reagir não diz nada.

## Achar o objeto pela força do sinal

1. Em **Radar**, escolha um aparelho Wi-Fi ou Bluetooth e toque em **Localizar**.
2. Ande devagar e siga a tendência.
3. Quando suspeitar de um objeto, use **É este objeto?**: meça no meio do cômodo e depois encostado. Se for ele, o sinal sobe 15 dB ou mais.
4. Se você desconfia de um objeto mas não sabe qual aparelho é, use **Comparar todos**. A lista mostra quem fica muito mais forte perto dele.

O Bluetooth é ouvido pelo tablet, sem a placa e sem conectar em nada. Toque em **Buscar Bluetooth também** e aceite a permissão. Muitas câmeras só anunciam por Bluetooth durante a instalação, então não aparecer ali não diz nada. No computador, só há Wi-Fi.

## Este objeto tem Wi-Fi?

Fica em **Avançado**. Serve para carregador, relógio ou luminária que não deveria ter Wi-Fi. Ponha a placa a menos de 1 metro, tire o objeto da tomada quando o app pedir e ligue de novo. O app procura quem se calou e voltou, e pede para repetir antes de concluir. Leva de 2 a 5 minutos.

Em casas simuladas, com o firmware 1.6, ele confirmou cerca de 70% das câmeras quietas e 90% das lâmpadas. Em 3 a 4% dos testes confirmou um aparelho errado. São números de uma simulação com taxas supostas, não de casas reais. Não ver Wi-Fi nunca quer dizer limpo.

## Testar um aparelho só

No **Radar** ou em **Localizar**, escolha o aparelho e toque em **Testar este**. A placa fica no canal dele, o tráfego dele aparece na tela durante o teste, e o resultado fala só dele. Os outros aparelhos servem de comparação: se vários mudarem juntos, o app não culpa o escolhido.

Olhar só um deixa o teste mais sensível, porque não é preciso descontar a chance de coincidência entre dezenas de aparelhos. Em simulação de Presença com 13 aparelhos no canal, uma câmera por evento passou de 42% para cerca de 95% de acerto por teste, com alarme falso perto de 1%. São tráfegos inventados, não casas reais. Se um teste geral apontou alguém, o teste só dele começa a contagem do zero.

"Não reagiu" não quer dizer que não é câmera. Aparelho ouvido só por Bluetooth não passa por esses testes, porque eles medem Wi-Fi.

## De que lado vem o sinal

Em **Localizar**, com o app no tablet, **Girar para achar o lado** usa o seu corpo como barreira. Segure o tablet junto ao peito, com a placa na frente, e dê uma volta lenta sem sair do lugar. O giroscópio liga cada leitura a um ângulo, e a tela mostra uma faixa larga do lado de onde o sinal chega mais forte. Uma segunda volta, alguns passos ao lado, confirma ou desmente.

É uma dica, não uma seta. As paredes refletem o sinal, e a faixa pode apontar para a porta por onde ele entra. Só foi medido em simulação. Confira aí com uma lâmpada smart antes de confiar.

## Ping, para localizar mais rápido

Aparelho quieto dá poucas leituras de sinal. Em **Localizar**, com o tablet no mesmo Wi-Fi que ele, **Usar ping** faz o tablet chamar o aparelho até 10 vezes por segundo, e a placa mede a força das respostas. A tela mostra quantas leituras por segundo chegam; o firmware entrega no máximo 5. Se a busca em **Rede** já ligou o IP ao endereço físico, o app chama só ele. Senão, chama os aparelhos da rede que podem ser ele, no máximo 100 vezes por segundo no total. **Comparar todos** também usa o ping quando a busca já foi feita.

O tempo de resposta não mede distância. O ping não alcança aparelho de outra rede, nem funciona se o roteador isola os hóspedes. Nos testes e no radar ele fica desligado, e o tráfego que ele cria não conta como transmissão.

## Vistoria rápida

Fica em **Avançado** e leva uns 5 minutos por cômodo. A placa ouve 3 pontos enquanto você procura.

1. **Silêncio.** Luz apagada por 30 segundos. Algumas câmeras dão um clique ou acendem um brilho vermelho ao mudar para a visão noturna.
2. **Lanterna.** Encoste a luz ao lado do olho e percorra a lista de objetos. Leve o tablet para outro canto duas vezes.
3. **Quem está aqui.** Marque o que você conhece e localize o resto.

Dá para pular entre os passos. O tempo de 5 minutos é uma meta, ainda não medida em uma casa real. Muitos aparelhos desconhecidos fazem passar disso. Os testes longos são opcionais.

## Quem está aqui?

O botão fica em **Avançado** e serve para câmera quieta, que quase não transmite. Meça em 3 pontos de cada cômodo, longe um do outro. Cada ponto leva de 30 a 60 segundos. O app compara a força do sinal entre os cômodos e lista os aparelhos e as redes Wi-Fi que parecem estar ali. Para cada um, marque **Sei o que é** ou use **Localizar**.

A comparação pode errar o cômodo, principalmente perto de paredes. Quem tem sinal parecido em dois cômodos aparece nos dois. Meça pelo menos dois cômodos.

## Busca na rede

No tablet, a busca é feita pelo próprio aplicativo, sem senha e sem a placa. O tablet precisa estar no Wi-Fi do lugar. Ele chama todos os endereços, escuta os anúncios dos aparelhos (ONVIF, UPnP, mDNS, NetBIOS e protocolos de câmeras) e pergunta às portas abertas o que são. Cada palpite aparece com o motivo.

A placa também faz a busca, em redes de 2,4 GHz. É a única opção no computador, e no tablet ela completa a lista com o endereço físico de cada aparelho. A partir do firmware 1.5, ela espera mais por celulares dormindo e não perde portas quando uma demora.

A busca só descobre e identifica. Ela não testa senhas, não explora falhas e não abre vídeo. A permissão de internet do Android existe só para isso: o aplicativo não envia nada para fora.

Se só o roteador responder, a rede deve isolar os hóspedes. O app avisa que não dá para ver, e isso não conta como limpo.

## Olhar

A lista começa pelos disfarces mais comuns nos casos noticiados: tomadas e carregadores, relógios e peças de teto. Em cada item, marque **Limpo**, **Estranho** ou **Não tem**. Muita câmera escondida só grava no cartão e não emite rádio, então o relatório não diz "Nada encontrado" enquanto essa lista não estiver completa.

## Como ele decide

**Transmitindo sem parar** mostra um fluxo ao vivo, que pode ser vídeo ou só áudio. O app marca quem envia dados em pelo menos 9 de cada 10 segundos, por 2 minutos, em ritmo regular e bem mais do que recebe. Chamada de vídeo e envio de arquivo também podem fazer isso, então o passo seguinte é localizar e olhar. Envios isolados ficam só no histórico de cada aparelho, porque quase todos fazem.

A câmera pode ser de qualquer marca, então só o comportamento repetido leva a "indício forte": transmitir quando você entra, ou acompanhar a luz. Fabricante e respostas na rede só adiantam a busca. A falta deles nunca conta como sinal de que está limpo.

Em Presença, as entradas são sorteadas. O app compara o que aconteceu com outras 4.000 agendas possíveis, para um aparelho que transmite de tempos em tempos não passar por câmera. O teste de luz só vira forte depois do Controle. Quem reage aos bipes sem ninguém entrar pode ser caixa de som ou câmera que grava ao ouvir barulho, então vale localizar. Um serviço de vídeo na rede é pista, nunca conclusão.

A placa tem uma antena e não lê os dados de aparelhos que transmitem com duas. O roteador confirma esses pacotes em quadros curtos que ela consegue ler, então o app conta as confirmações. Nesse caso a tela mostra pacotes por segundo, e não kb/s, porque o tamanho deles é desconhecido. Se a luz mudar só o tamanho dos pacotes, o teste de luz não percebe. Os dados brutos guardam bytes lidos e confirmações em séries separadas.

Presença funciona melhor em um canal só. Para revezar entre até 4 canais sem perder envios curtos, a placa precisa do firmware 1.3 ou mais novo. Com um firmware anterior, o revezamento passeia pelos 13 canais e perde quase todo envio de 1 segundo ou menos. Nesse caso o app avisa que a cobertura foi parcial.

## O que ele não vê

| Câmera | O que ajuda |
|---|---|
| Wi-Fi de 5 GHz | Só a busca na rede, se estiver na mesma rede e sem isolamento |
| Cartão SD, desligada ou com fio | Só a busca visual, na aba Olhar |
| Quieta, com Wi-Fi de 2,4 GHz ligado | "Quem está aqui?", encostar a placa ou tirar da tomada |
| Só transmite ao ver alguém | Teste de presença |
| Grava ao ouvir barulho | Teste de som, se o alerta estiver ligado |
| Só manda um aviso pequeno quando vê alguém | Presença em um canal só. Chega no máximo a suspeito |
| Vídeo em ritmo constante | Luz e Movimento podem falhar. O radar marca como "Sem parar" depois de 2 minutos |
| Wi-Fi 6 ou transmissão com várias antenas | O firmware 1.4 conta os pacotes pelas confirmações do roteador. Funcionou com um celular como câmera. Ainda não testado com outras |

Nenhum resultado prova que um lugar não tem câmera. A taxa de acerto em casas reais ainda não foi medida.

## VL53L0X (opcional, experimental)

VIN no 3V3, GND no GND, SDA no GPIO 8 e SCL no GPIO 9. O sensor mede luz perto de 940 nm, então dificilmente percebe iluminadores de 850 nm. Teste com um controle remoto apontado para ele.

## Privacidade

O firmware não decifra tráfego, não derruba conexões e não tenta senhas em nenhum aparelho. A senha do Wi-Fi fica só na memória da placa. A lista de aparelhos Bluetooth some ao fechar o aplicativo e não entra nos relatórios, a não ser que ele apareça ao comparar um objeto.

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
