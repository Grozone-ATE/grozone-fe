import {
  A11y,
  Autoplay,
  EffectFade,
  FreeMode,
  Mousewheel,
  Navigation,
  Pagination,
  Parallax,
} from "swiper/modules";

import "swiper/css";
import "swiper/css/effect-fade";
import "swiper/css/navigation";
import "swiper/css/pagination";

var menu = [
  '<div class="mil-icon-dot"><i class="fas fa-bullseye"></i></div>',
  '<div class="mil-icon-dot"><i class="fas fa-cogs"></i></div>',
  '<div class="mil-icon-dot"><i class="fas fa-chart-line"></i></div>',
  '<div class="mil-custom-dot mil-slide-4"></div>',
  '<div class="mil-custom-dot mil-slide-5"></div>',
  '<div class="mil-custom-dot mil-slide-6"></div>',
  '<div class="mil-custom-dot mil-slide-7"></div>',
];

export const SliderProps = {
  milReviewsSlider: {
    modules: [Navigation, Pagination, EffectFade, Parallax, A11y],
    pagination: {
      el: ".mil-revi-pagination",
      clickable: true,
      renderBullet: function (index, className) {
        return '<span class="' + className + '">' + menu[index] + "</span>";
      },
    },
    speed: 800,
    effect: "fade",
    parallax: true,
    navigation: {
      nextEl: ".mil-revi-next",
      prevEl: ".mil-revi-prev",
    },
  },
  milInfiniteSlider: {
    modules: [Autoplay, FreeMode, A11y],
    slidesPerView: 2,
    spaceBetween: 30,
    speed: 5000,
    autoplay: {
      delay: 0,
    },
    loop: true,
    freeMode: true,
    breakpoints: {
      992: {
        slidesPerView: 4,
      },
    },
  },
  milPortfolioSlider: {
    modules: [Navigation, Pagination, Parallax, Mousewheel, A11y],
    slidesPerView: 1,
    spaceBetween: 0,
    speed: 800,
    parallax: true,
    mousewheel: {
      enable: true,
    },
    navigation: {
      nextEl: ".mil-portfolio-next",
      prevEl: ".mil-portfolio-prev",
    },
    pagination: {
      el: ".swiper-portfolio-pagination",
      type: "fraction",
    },
  },
  milOneSlider: {
    modules: [Navigation, Pagination, Parallax, A11y],
    slidesPerView: 1,
    spaceBetween: 30,
    speed: 800,
    parallax: true,
    navigation: {
      nextEl: ".mil-portfolio-next",
      prevEl: ".mil-portfolio-prev",
    },
    pagination: {
      el: ".swiper-portfolio-pagination",
      type: "fraction",
    },
  },
  milTwoSlider: {
    modules: [Navigation, Pagination, Parallax, A11y],
    slidesPerView: 1,
    spaceBetween: 30,
    speed: 800,
    parallax: true,
    navigation: {
      nextEl: ".mil-portfolio-next",
      prevEl: ".mil-portfolio-prev",
    },
    pagination: {
      el: ".swiper-portfolio-pagination",
      type: "fraction",
    },
    breakpoints: {
      992: {
        slidesPerView: 2,
      },
    },
  },
};
