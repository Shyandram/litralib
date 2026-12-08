// Venue labels for workshop papers: a workshop named in any venue field, the DOI or a CVF open-access URL
// wins over a main-conference booktitle, and a known workshop or challenge series is kept in the label.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abbreviatedCollection } from '../public/paper-collection.js';

const label = (paper) => abbreviatedCollection(paper).short;

test('a workshop journal field wins over a main-conference booktitle', () => {
  // Shapes from the library: Scholar-style booktitle, DOI metadata in journal.
  assert.equal(label({ booktitle: 'Proceedings of the IEEE/CVF international conference on computer vision', journal: '2021 IEEE/CVF International Conference on Computer Vision Workshops (ICCVW)', doi: '10.1109/iccvw54120.2021.00210' }), 'ICCVW');
  assert.equal(label({ booktitle: 'Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition', journal: '2024 IEEE/CVF Conference on Computer Vision and Pattern Recognition Workshops (CVPRW)' }), 'CVPRW');
  assert.match(abbreviatedCollection({ booktitle: 'Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition', journal: '2023 IEEE/CVF Conference on Computer Vision and Pattern Recognition Workshops (CVPRW)' }).full, /Workshops/);
});

test('a workshop DOI or CVF open-access address marks the paper as a workshop paper', () => {
  assert.equal(label({ booktitle: 'Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition', doi: '10.1109/cvprw59228.2023.00178' }), 'CVPRW');
  assert.equal(label({ journal: 'Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition', url: 'https://openaccess.thecvf.com/content/CVPR2026W/NTIRE/html/Otsuka_IA-CLAHE_Image-Adaptive_Clip_Limit_Estimation_for_CLAHE_CVPRW_2026_paper.html' }), 'CVPRW-NTIRE');
  assert.equal(label({ booktitle: 'Proceedings of the IEEE/CVF International Conference on Computer Vision', url: 'https://openaccess.thecvf.com/content/ICCV2023W/AIM/html/x.html' }), 'ICCVW-AIM');
  assert.equal(label({ booktitle: 'Proceedings of the IEEE/CVF Winter Conference on Applications of Computer Vision', url: 'https://openaccess.thecvf.com/content/WACV2024W/RWS/html/x.html' }), 'WACVW-RWS');
  // Older CVF addresses.
  assert.equal(label({ booktitle: 'Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition', url: 'http://openaccess.thecvf.com/content_cvpr_2018_workshops/w13/html/x.html' }), 'CVPRW');
  assert.equal(label({ booktitle: 'Proceedings of the IEEE/CVF International Conference on Computer Vision', url: 'https://openaccess.thecvf.com/content_ICCVW_2019/html/x.html' }), 'ICCVW');
  // Only an address: the label still comes out.
  assert.equal(label({ url: 'https://openaccess.thecvf.com/content/CVPR2025W/NTIRE/papers/x.pdf' }), 'CVPRW-NTIRE');
});

test('a challenge series in a workshop paper title joins the label', () => {
  assert.equal(label({ title: 'Ntire 2017 challenge on single image super-resolution: Methods and results', booktitle: 'Proceedings of the IEEE conference on computer vision and pattern recognition workshops' }), 'CVPRW-NTIRE');
  assert.equal(label({ title: 'AIM 2020 challenge on real image super-resolution', booktitle: 'European Conference on Computer Vision Workshops' }), 'ECCVW-AIM');
  // Not a workshop venue: the title alone changes nothing.
  assert.equal(label({ title: 'Lessons from NTIRE 2023 for blind restoration', booktitle: 'Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition' }), 'CVPR');
});

test('main-conference papers keep their labels', () => {
  assert.equal(label({ booktitle: 'Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition', doi: '10.1109/cvpr52729.2023.00100', url: 'https://openaccess.thecvf.com/content/CVPR2023/html/x.html' }), 'CVPR');
  assert.equal(label({ booktitle: 'Proceedings of the IEEE conference on computer vision and pattern recognition workshops' }), 'CVPRW');
  assert.equal(label({ journal: '2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)' }), 'CVPR');
  assert.equal(label({ booktitle: 'Computer Vision – ECCV 2024' }), 'ECCV');
  assert.equal(label({ journal: 'Proceedings of the IEEE/CVF Winter Conference on Applications of Computer Vision' }), 'WACV');
  assert.equal(label({ arxiv: '2604.17306', title: 'The First Challenge on Mobile Real-World Image Super-Resolution at NTIRE 2026', type: 'misc' }), 'arXiv');
});

test('similar label slips: IJCAI, IEEE and ACM journals, ECCV workshops with a year', () => {
  assert.equal(label({ booktitle: 'Proceedings of the Thirty-Fourth International Joint Conference on Artificial Intelligence' }), 'IJCAI');
  assert.equal(label({ booktitle: 'Proceedings of the AAAI Conference on Artificial Intelligence' }), 'AAAI');
  assert.equal(label({ journal: 'IEEE Transactions on Circuits and Systems for Video Technology' }), 'TCSVT');
  assert.equal(label({ journal: 'IEEE Transactions on Visualization and Computer Graphics' }), 'TVCG');
  assert.equal(label({ journal: 'Communications of the ACM' }), 'CACM');
  assert.equal(label({ journal: 'IEEE Signal Processing Letters' }), 'SPL', 'publisher names drop out of initials');
  assert.equal(label({ booktitle: 'Computer Vision – ECCV 2024 Workshops' }), 'ECCVW');
});
