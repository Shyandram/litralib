// A small paper in the shape pdftotext gives the full-text index: front matter, method, experiments, references.
export const kernelGanPages = [
  { page: 1, body: `Blind Super-Resolution Kernel Estimation using an Internal-GAN. Sefi Bell-Kligler, Assaf Shocher, Michal Irani.
Abstract. Super-resolution (SR) methods typically assume that the low-resolution (LR) image was downscaled from the unknown
high-resolution (HR) image by a fixed ideal downscaling kernel (e.g. bicubic). However, this is rarely the case in real LR images.
We show that the SR-kernel is the one that maximizes the similarity of recurring patches across scales of the LR image.
1 Introduction. Deep SR networks perform poorly on real images whose kernel differs from the one they were trained on.` },
  { page: 2, body: `2 Related work. Non-blind SR assumes a known kernel. Blind SR methods estimate the kernel with priors or iterative
optimization. Zero-shot super-resolution (ZSSR) trains an image-specific network on the test image itself and can take a given kernel.
Internal statistics of natural images: small patches recur within and across scales of a single image.` },
  { page: 3, body: `3 KernelGAN. We train an image-specific GAN on the LR test image alone. The generator G is a deep linear network with
no activations that downscales the image; the discriminator D is fully convolutional and judges 32x32 patches, with no pooling.
The generator learns to downscale the LR image so that the discriminator cannot distinguish its patch distribution from the patch
distribution of the LR image. At convergence the kernel is extracted from the generator by convolving its linear layers into a single
13x13 kernel. Training takes about 3000 iterations, roughly one minute on a GPU.` },
  { page: 4, body: `3.1 Kernel regularization. A loss constrains the kernel to sum to one, be centered, have sparse boundaries and be
non-negative. 3.2 Deep linear generator. Although the generator is linear, depth helps optimization compared with a single
convolution layer, matching results of deep linear networks theory.` },
  { page: 5, body: `4 Experiments. We introduce DIV2KRK, 100 DIV2K validation images each degraded with a random anisotropic Gaussian
kernel and noise. Table 1 reports PSNR/SSIM for x2 and x4. KernelGAN + ZSSR reaches 29.81 dB at x2, against 26.69 dB for bicubic-trained
EDSR and 28.17 dB for the best blind baseline. Kernel estimation error correlates with final SR quality. Limitations: each image needs its
own training run, and very small images do not contain enough patches.` },
  { page: 6, body: `References. [1] Shocher, Cohen, Irani. Zero-shot super-resolution using deep internal learning. CVPR 2018.
[2] Lim et al. Enhanced deep residual networks for single image super-resolution. [3] Michaeli, Irani. Nonparametric blind super-resolution.
[4] Goodfellow et al. Generative adversarial networks. [5] Agustsson, Timofte. NTIRE challenge on single image super-resolution: DIV2K.` },
];
