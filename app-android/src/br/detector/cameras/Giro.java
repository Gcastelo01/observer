package br.detector.cameras;

/** Para onde a pessoa está virada, só pelo giro do tablet. Não usa a bússola, que erra perto de metal. */
final class Giro {
    /**
     * r: matriz 3x3 do Android, do aparelho para o mundo. tela: rotação da tela (0 a 3, em quartos de volta).
     * Devolve graus no sentido horário, visto de cima. O zero é qualquer.
     */
    static float graus(float[] r, int tela) {
        // O alto da tela aponta para a frente com o tablet deitado, e as costas dele com o tablet em pé. A soma serve aos dois.
        int c = tela % 2 == 0 ? 1 : 0, s = tela < 2 ? 1 : -1;
        double x = s * r[c] - r[2], y = s * r[3 + c] - r[5];
        return (float) ((450 - Math.toDegrees(Math.atan2(y, x))) % 360);
    }
}
