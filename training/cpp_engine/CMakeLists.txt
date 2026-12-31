cmake_minimum_required(VERSION 3.18)
project(aoi_fast LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

file(GLOB AOI_FAST_SOURCES CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/src/*.cpp")

add_library(aoi_fast SHARED ${AOI_FAST_SOURCES})
target_include_directories(aoi_fast PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")

find_package(Threads REQUIRED)
target_link_libraries(aoi_fast PRIVATE Threads::Threads)

if(MSVC)
    target_compile_options(aoi_fast PRIVATE /O2 /arch:AVX2)
else()
    target_compile_options(aoi_fast PRIVATE -O3 -DNDEBUG -Wall -Wextra -Wno-unused-parameter)
    if(CMAKE_SYSTEM_PROCESSOR MATCHES "x86_64|AMD64")
        target_compile_options(aoi_fast PRIVATE -mavx2 -mfma)
    endif()
endif()
