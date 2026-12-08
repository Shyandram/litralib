// Synthetic notation examples. No claims about a particular published paper.
export const mathCases = [
  { name: 'fraction', latex: String.raw`y=\frac{a}{b}` },
  { name: 'Greek and sum', latex: String.raw`\mathcal{L}(\theta)=\frac{1}{N}\sum_{i=1}^{N}(f_\theta(x_i)-y_i)^2` },
  { name: 'matrix', latex: String.raw`A=\begin{bmatrix}1&2\\3&4\end{bmatrix}` },
  { name: 'aligned', latex: String.raw`\begin{aligned}a&=b+c\\d&=a^2\end{aligned}` },
  { name: 'attention', latex: String.raw`Y=\operatorname{softmax}\left(\frac{QK^\top}{\sqrt{d}}\right)V` },
  { name: 'cases', latex: String.raw`f(x)=\begin{cases}x^2&x\ge 0\\0&x<0\end{cases}` },
  { name: 'integral', latex: String.raw`F=\int_0^1 \sqrt{x}\,dx` },
  { name: 'partial derivative', latex: String.raw`g=\frac{\partial \mathcal{L}}{\partial \theta}` },
  { name: 'expectation', latex: String.raw`E=\mathbb{E}_{x\sim p(x)}\left[\lVert x\rVert_2^2\right]` },
  { name: 'accents', latex: String.raw`\hat{x}_{t+1}=\alpha_t x_t+\epsilon_t` },
];
export function exampleEquation(latex = mathCases[1].latex) {
  return { title: 'Training objective', latex, reference: 'Equation 1 (synthetic example)', sourceQuote: `The objective is ${latex}.`, symbols: [{ symbol: String.raw`\theta`, meaning: 'Trainable parameters of the predictor.' }, { symbol: 'N', meaning: 'Number of training examples.' }, { symbol: 'x_i', meaning: 'Input of example i.' }, { symbol: 'y_i', meaning: 'Target value of example i.' }], explanation: 'Average squared prediction error trains the predictor to match targets; larger residuals contribute more.', steps: ['Evaluate the predictor on each input.', 'Subtract the target and square each residual.', 'Average across examples, then optimize the trainable parameters.'] };
}
